/** The address to open: the port is added only when the URL does not carry one. */
export function integrationUrl(url: string, port: number | null | undefined): string {
  if (!port || /^[a-z]+:\/\/[^/]+:\d+(\/|$)/i.test(url)) return url;
  return url.replace(/^([a-z]+:\/\/[^/]+)/i, `$1:${port}`);
}
