import Link from "next/link";

import { AccountEntry } from "@/components/account-entry";

export default function RegisterPage() {
  return (
    <AccountEntry title="Registration is closed">

      <div className="border-t border-border pt-6">
        <p className="text-[13px] text-muted-foreground">
          New accounts are not being accepted.
        </p>
      </div>

      <p className="mt-4 text-center text-[13px] text-muted-foreground">
        <Link href="/login" className="font-medium text-primary hover:underline">
          Return to sign in
        </Link>
      </p>
    </AccountEntry>
  );
}
