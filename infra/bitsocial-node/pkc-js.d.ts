/** pkc-js is installed in the image alone (README.md), so its own types are not here. */
declare module "@pkcprotocol/pkc-js" {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export default function PKC(options: Record<string, unknown>): Promise<any>;
}
