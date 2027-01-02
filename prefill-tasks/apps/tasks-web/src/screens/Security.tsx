import { api, errorMessage, type Me } from "../api";
import { PlanCard } from "../../../../../prefill-web/src/shared/PlanCard";
import { ChangePassword, RecoveryKey } from "./SecurityCredentials";
import { DeleteAccount, ChangeEmail, Devices } from "./SecurityAccount";

/** Password and recovery key. Both ask for the current password again. */
/**
 * The account half of settings: profile, security and keys, plan and billing. Each part has an
 * id the settings menu scrolls to. Everything here goes to the shared prefill account.
 */
export function AccountSections({ me, onChanged, onSignedOut, onBack, section }: { me: Me; onChanged: (me: Me) => void; onSignedOut: () => void; onBack: () => void; section?: string }) {
  const head = "mb-3 font-mono text-[12px] text-muted";
  const show = (id: string) => !section || section === id;
  return (
    <>
      {show("profile") && (
        <div id="profile" className="flex scroll-mt-6 flex-col gap-4">
          <h2 className={head}>Profile</h2>
          <p className="text-[14px]">
            Signed in as <span className="font-medium">{me.user.email}</span>. One prefill account works in Notes, Journal, Tasks, Drive, Docs, Sheets and Books.
          </p>
          <ChangeEmail me={me} />
          <div>
            <button type="button" onClick={onSignedOut} className="nbtn">
              Sign out on this device
            </button>
          </div>
        </div>
      )}
      {show("security") && (
        <div id="security" className="flex scroll-mt-6 flex-col gap-6">
          <h2 className={head}>Security &amp; keys</h2>
          <ChangePassword me={me} onChanged={onChanged} />
          <Devices onSignedOut={onSignedOut} />
          <RecoveryKey me={me} onChanged={onChanged} />
          <DeleteAccount me={me} />
        </div>
      )}
      {show("plan") && (
        <div id="plan" className="flex scroll-mt-6 flex-col gap-4">
          <h2 className={head}>Plan &amp; billing</h2>
          <PlanCard me={me} api={api} describeError={errorMessage} onChanged={onChanged} onBack={onBack} />
        </div>
      )}
    </>
  );
}
