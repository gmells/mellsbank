'use server';

import { ID, Query } from "node-appwrite";
import { createAdminClient, createSessionClient } from "../appwrite";

import { encryptId, extractCustomerIdFromUrl, parseStringify } from "../utils";
import { CountryCode, ProcessorTokenCreateRequest, ProcessorTokenCreateRequestProcessorEnum, Products } from "plaid";
import { plaidClient } from "@/lib/plaid";
import { revalidatePath } from "next/cache";
import { addFundingSource, createDwollaCustomer } from "./dwolla.actions";
import { cookies } from "next/headers";

const { 
    APPWRITE_DATABASE_ID: DATABASE_ID, 
    APPWRITE_USER_COLLECTION_ID: USER_COLLECTION_ID, 
    APPWRITE_BANK_COLLECTION_ID: BANK_COLLECTION_ID,
 } = process.env;


export const getUserInfo = async ({ userId }: getUserInfoProps) => {
    try {
        const { database } = await createAdminClient();

        const user = await database.listDocuments(
            DATABASE_ID!,
            USER_COLLECTION_ID!,
            [Query.equal('userId', [userId])]
        )

        return parseStringify(user.documents[0]);
    } catch (error) {
        console.log(error);
    }
}


export const signIn = async ({email, password}: signInProps) => {
    const cookieStore = await cookies();
    try {
        const { account }  = await createAdminClient();
        const session = await account.createEmailPasswordSession(email, password);
      
        cookieStore.set("appwrite-session", session.secret, {
          path: "/",
          httpOnly: true,
          sameSite: "strict",
          secure: true,
        });

        const user = await getUserInfo({ userId: session.userId})

        return parseStringify(user);
    } catch (error) {
        console.log('Error', error)
    }
}


export const signUp = async ({ password, ...userData}: SignUpParams) => {
    const cookieStore = await cookies();
    const {email, firstName, lastName} = userData

    let newUserAccount;

    try {
        const { account, database }  = await createAdminClient();
       

        newUserAccount = await account.create(
            ID.unique(), 
            email, 
            password, 
            `${firstName} ${lastName}`
        );

        if(!newUserAccount) throw new Error('Error creating user')

        const dwollaCustomerUrl = await createDwollaCustomer({
            ...userData,
            type: 'personal'
        })

        if(!dwollaCustomerUrl) throw new Error('Error creating Dwolla customer')

        const dwollaCustomerId = extractCustomerIdFromUrl(dwollaCustomerUrl);

        const newUser = await database.createDocument(
            DATABASE_ID!,
            USER_COLLECTION_ID!,
            ID.unique(),
            {
                ...userData,
                userId: newUserAccount.$id,
                dwollaCustomerId,
                dwollaCustomerUrl,
            }
        )

        const session = await account.createEmailPasswordSession(email, password);
      
        cookieStore.set("appwrite-session", session.secret, {
          path: "/",
          httpOnly: true,
          sameSite: "strict",
          secure: true,
        });

        return parseStringify(newUser);
    } catch (error) {
        console.log('Error', error)
    }
}

// ... your initilization functions

export async function getLoggedInUser() {
    try {
      const { account } = await createSessionClient();

      const result = await account.get();

      const user = await getUserInfo({ userId: result.$id })

      return parseStringify(user);
    } catch (error) {
        console.log(error);
      return null;
    }
  }

  
export const logoutAccount = async () => {
    try {
         const { account } = await createSessionClient();

        (await cookies()).delete('appwrite-session');

         await account.deleteSession('current')
    } catch (error) {
        
        return error;
    }
}


export const createLinkToken = async (user: User) => {
    try {

        const tokenParams = {
            user: {
                client_user_id: user.$id
            },
            client_name: `${user.firstName} ${user.lastName}`,
            products: ['auth', 'transactions'] as Products[],
            language: 'en',
            country_codes: ['US'] as CountryCode[],
        };


        const response = await plaidClient.linkTokenCreate(tokenParams);

        return { link_token: response.data.link_token }; // Remove parseStringify
    }  catch (error) {
        console.log(error);
      }
};

// Link token for Plaid Link "update mode", used when a bank returns
// ITEM_LOGIN_REQUIRED. The access token never leaves the server: the client
// only sends the bank's Appwrite document id, and we check it belongs to the
// signed-in user.
export const createUpdateLinkToken = async ({
    appwriteItemId,
}: {
    appwriteItemId: string;
}) => {
    try {
        const user = await getLoggedInUser();
        if (!user) return { error: "Not signed in" };

        const bank: Bank | undefined = await getBank({ documentId: appwriteItemId });
        if (!bank || bank.userId !== user.$id) return { error: "Bank not found" };

        const response = await plaidClient.linkTokenCreate({
            user: { client_user_id: user.$id },
            client_name: `${user.firstName} ${user.lastName}`,
            language: 'en',
            country_codes: ['US'] as CountryCode[],
            access_token: bank.accessToken,
        });

        return { link_token: response.data.link_token };
    } catch (error) {
        console.error("Error creating update link token:", error);
        return { error: "Could not start the reconnect. Try again later." };
    }
};



export const createBankAccount = async ({
    userId,
    bankId,
    accountId,
    accessToken,
    fundingSourceUrl,
    shareableId,
}: createBankAccountProps) => {
    try {
        const { database } = await createAdminClient();

        const bankAccount = await database.createDocument(
            DATABASE_ID!,
            BANK_COLLECTION_ID!,
            ID.unique(),
            {
                userId,
                bankId,
                accountId,
                accessToken,
                fundingSourceUrl,
                shareableId,
            }
        )

        return parseStringify(bankAccount);
    } catch (error) {
        console.log(error);
    }
}


export const exchangePublicToken = async ({
    publicToken,
    user,
}: exchangePublicTokenProps) => {
    try {
        console.log("🔄 Exchanging Public Token for Access Token...");

        // Exchange public token for access token and item ID 
        const response = await plaidClient.itemPublicTokenExchange({ public_token: publicToken });

        const accessToken = response.data.access_token;
        const itemId = response.data.item_id;


        // Get account information from Plaid using the access token
        const accountResponse = await plaidClient.accountsGet({ access_token: accessToken });
        const accountData = accountResponse.data.accounts[0];
        

        // Create a processor token for Dwolla using the access token and account ID
        const request: ProcessorTokenCreateRequest = {
            access_token: accessToken,
            account_id: accountData.account_id,
            processor: "dwolla" as ProcessorTokenCreateRequestProcessorEnum
        };

        const processorTokenResponse = await plaidClient.processorTokenCreate(request);
        const processorToken = processorTokenResponse.data.processor_token;


        // Create a funding source URL for the account using the Dwolla customer ID, processor token, and bank name
        const fundingSourceUrl = await addFundingSource({
            dwollaCustomerId: user.dwollaCustomerId,
            processorToken,
            bankName: accountData.name,
        });

        if (!fundingSourceUrl) {
            
            throw new Error("Funding Source URL creation failed.");
        }

      
        await createBankAccount({
            userId: user.$id,
            bankId: itemId,
            accountId: accountData.account_id,
            accessToken,
            fundingSourceUrl,
            shareableId: encryptId(accountData.account_id)
        });


        // Revalidate the path to reflect the changes
        revalidatePath("/");

        // Return a success message
        return parseStringify({
            publicTokenExchange: "complete",
        });

    } catch (error) {
        console.error("An error occurred while exchanging the public token:", error);
    }
};


export const getBanks = async ({ userId}: getBanksProps) => {
    try {
        const { database } = await createAdminClient();

        const banks = await database.listDocuments(
            DATABASE_ID!,
            BANK_COLLECTION_ID!,
            [Query.equal('userId', [userId])]
        )

        return parseStringify(banks.documents);
    } catch (error) {
        console.log(error);
    }
}


export const getBank = async ({ documentId}: getBankProps) => {
    try {
        const { database } = await createAdminClient();

        const bank = await database.listDocuments(
            DATABASE_ID!,
            BANK_COLLECTION_ID!,
            [Query.equal('$id', [documentId])]
        )

        return parseStringify(bank.documents[0]);
    } catch (error) {
        console.log(error);
    }
}


export const getBankByAccountId = async ({ accountId }: getBankByAccountIdProps) => {
    try {
        const { database } = await createAdminClient();

        const bank = await database.listDocuments(
            DATABASE_ID!,
            BANK_COLLECTION_ID!,
            [Query.equal('accountId', [accountId])]
        )

        if(bank.total !== 1) return null;

        return parseStringify(bank.documents[0]);
    } catch (error) {
        console.log(error);
    }
}
