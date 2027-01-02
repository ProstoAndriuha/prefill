import { useEffect } from "react";
import { api, errorMessage, type Me } from "../api";
import { PlanCard } from "../../../../../prefill-web/src/shared/PlanCard";
import { Button, Logo } from "../ui";
import { ChangeEmail } from "./Security.email.tsx";
import { ChangePassword } from "./Security.password.tsx";
import { Devices } from "./Security.devices.tsx";
import { RecoveryKey } from "./Security.recovery.tsx";
import { DeleteAccount } from "./Security.delete.tsx";

export function Security({ me, section, onBack, onChanged, onSignedOut }: { me: Me; /** Scroll to this part: password, recovery, plan, email, devices, delete. */ section?: string; onBack: () => void; onChanged: (me: Me) => void; onSignedOut: () => void }) {
  useEffect(() => {
    if (section) document.getElementById(section)?.scrollIntoView({ block: "start" });
  }, [section]);
  return (
    <div className="enter-fade min-h-dvh">
      <header className="border-b border-hair">
        <div className="mx-auto flex h-14 max-w-[880px] items-center justify-between gap-4 px-5">
          <Logo />
          <button onClick={onBack} className="text-[13px] font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
            Back to workspace
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-[880px] px-5 py-12">
        <h1 className="text-[28px] font-semibold tracking-tight">Account</h1>
        <p className="mt-2 text-[15px] text-muted">{me.user.email}</p>
        <div className="mt-10 flex max-w-[560px] flex-col gap-8">
          <ChangeEmail me={me} />
          <div>
            <Button type="button" variant="plain" onClick={onSignedOut}>
              Sign out on this device
            </Button>
          </div>
          <ChangePassword me={me} onChanged={onChanged} />
          <Devices onSignedOut={onSignedOut} />
          <RecoveryKey me={me} onChanged={onChanged} />
          <PlanCard me={me} api={api} describeError={errorMessage} onChanged={onChanged} onBack={onBack} />
          <DeleteAccount me={me} />
        </div>
      </main>
    </div>
  );
}
