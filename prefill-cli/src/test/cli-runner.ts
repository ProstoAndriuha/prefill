import { main } from "../cli.ts";

export async function runCli(argv: string[]): Promise<{ code: number; json: Record<string, unknown> }> {
  let buf = "";
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    buf += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  }) as typeof process.stdout.write;
  try {
    const code = await main([...argv, "--json"]);
    return { code, json: buf.trim() ? JSON.parse(buf.trim()) : {} };
  } finally {
    process.stdout.write = origWrite;
  }
}
