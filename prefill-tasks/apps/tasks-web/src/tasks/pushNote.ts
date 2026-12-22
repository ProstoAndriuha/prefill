export type TestPushSummary = {
  sent: number;
  attempted: number;
  failed: number;
  expired: number;
};

export function formatTestPushNote(result: TestPushSummary): string {
  const { sent, attempted, failed, expired } = result;
  if (attempted === 0) return "No enabled devices. Turn reminders on here first.";
  if (sent === attempted) return `Sent to ${sent === 1 ? "one device" : `${sent} devices`}.`;
  const issues = [
    failed > 0 ? `${failed} rejected by push provider` : null,
    expired > 0 ? `${expired} expired and removed` : null,
  ].filter(Boolean);
  if (sent === 0) {
    if (expired > 0 && failed === 0) {
      return expired === 1
        ? "That device's subscription expired and was removed. Turn reminders on again."
        : `${expired} device subscriptions expired and were removed. Turn reminders on again.`;
    }
    if (failed > 0 && expired === 0) {
      return "The push provider rejected the test notification. Your device stays enabled; try again later.";
    }
    return `No device received it (${issues.join(", ")}).`;
  }
  return `Sent to ${sent} of ${attempted} devices (${issues.join(", ")}).`;
}
