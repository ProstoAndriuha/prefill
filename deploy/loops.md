# Prefill email

Use the [Loops domain settings](https://app.loops.so/settings?page=domain) to confirm that `prefill.here` is verified. The drafts use the local part `hi`, so the sender and reply address are both `hi@prefill.here`. Keep Resend working until delivery has been tested.

## Accounts

With a server-side Loops API key in the environment, run this **once** from the repository root to create four editable drafts.

```sh
node scripts/loops.mjs account
```

Each run creates new drafts. If interrupted, inspect Loops before retrying. Use e.g. `node scripts/loops.mjs account welcome` for just one missing template. The script prints IDs only. Preview the drafts, test against an inbox you control and publish them in Transactional. Review the verification and change buttons with fragment URLs and verify that the actual token survives the click. In the notice editor insert the subject data variable in the subject field if you prefer the exact original subjects. The static fallback keeps the full title in the body.

| Setting | Template | Variables |
| --- | --- | --- |
| LOOPS_VERIFY_ID | verify | link |
| LOOPS_CHANGE_ID | change | link |
| LOOPS_NOTICE_ID | notice | subject, message |
| LOOPS_WELCOME_ID | welcome | none |

Put the four IDs and `LOOPS_API_KEY` in the deployed private `/config/accounts.env` with `REQUIRE_EMAIL_VERIFICATION=true` and `LOG_EMAILS=false`. Deploy the updated API and restart with that file. A partial ID configuration with a key fails startup. The key selects Loops ahead of Resend and SMTP. Keep a protected copy of the original configuration and image. To roll back, restore the previous provider settings, remove the Loops key and restart with the previous image. No automatic cross-provider retries occur.

To test the actual Accounts mailer, export the five Loops settings above in a private shell and run the following command. It uses the [Loops test recipient domain](https://loops.so/docs/api-reference/send-transactional-email) for all four templates. Follow up with an inbox preview to check rendering.

```sh
cargo test --locked -p accounts-api --lib mail::tests::loops_transactional_contract -- --ignored --exact
```

The account activation email goes out in the background on first successful verification. Delivery is best effort and a send failure is logged without undoing verification. Keep the message about using the newly activated account. Leave the separate contact-added welcome workflow off so newsletter signups do not receive account mail. Password login and recovery-key sign-in do not send email.

## Learn

The static form uses the public form endpoint and list ID in `prefill-learn/src/lib/newsletter.mjs`. Replace both for another workspace. Never put API keys in the Learn build. Deploy the Learn Worker separately. Confirm the form adds a test subscriber to **Prefill Learn** in the preference center. For confirmed signups enable double opt-in under Sending after reviewing its workspace-wide effect.

After publishing, pass the live canonical article URL including its trailing slash. This works for series and lessons, including undated pages.

```sh
node scripts/loops.mjs learn https://prefill.here/learn/SERIES/LESSON/
```

The command reads the live page title and summary, creates a campaign targeting only the Prefill Learn list and checks the returned list ID before writing content. Run once per announcement. Review the audience, unsubscribe footer and article link in Loops, then send or schedule. No account export, audience-wide mailing or automatic broadcast occurs.
