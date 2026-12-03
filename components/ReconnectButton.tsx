"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PlaidLinkOnSuccess, usePlaidLink } from "react-plaid-link";
import { Button } from "./ui/button";
import { createUpdateLinkToken } from "@/lib/actions/user.actions";

// Re-authenticates a bank that Plaid reports as ITEM_LOGIN_REQUIRED, using
// Plaid Link in update mode. The access token stays the same, so on success
// we only need to refresh the page to load the bank's data again.
const ReconnectButton = ({ appwriteItemId }: { appwriteItemId: string }) => {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [requested, setRequested] = useState(false);

  const onSuccess = useCallback<PlaidLinkOnSuccess>(() => {
    setToken(null);
    setRequested(false);
    router.refresh();
  }, [router]);

  const { open, ready } = usePlaidLink({
    token,
    onSuccess,
    onExit: () => setRequested(false),
  });

  // Open Link as soon as the token for this bank has loaded.
  useEffect(() => {
    if (requested && token && ready) open();
  }, [requested, token, ready, open]);

  const handleClick = async () => {
    setError("");
    setRequested(true);
    if (token) return;
    const res = await createUpdateLinkToken({ appwriteItemId });
    if ("link_token" in res && res.link_token) {
      setToken(res.link_token);
    } else {
      setRequested(false);
      setError(("error" in res && res.error) || "Could not start the reconnect.");
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <Button
        onClick={handleClick}
        disabled={requested}
        className="bg-red-500 text-white hover:bg-red-600"
      >
        {requested ? "Opening..." : "Reconnect bank"}
      </Button>
      {error && <p className="text-12 text-red-600">{error}</p>}
    </div>
  );
};

export default ReconnectButton;
