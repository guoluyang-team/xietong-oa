type AppLocation = {
  appId: string;
  teamId: string;
  apiKey: string;
  extensionId?: string;
  installationId?: string;
};

/** Only mirror routes inside the currently authenticated installation. */
export function hostAppLocation(config: AppLocation, value: unknown) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//")
  )
    return null;
  const url = new URL(value, "https://application.invalid");
  const prefix = config.extensionId
    ? `/extensions/${config.appId}/${config.extensionId}/t/${config.teamId}`
    : `/t/${config.teamId}/${config.apiKey}`;
  if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/"))
    return null;
  url.searchParams.delete("access_token");
  url.searchParams.delete("installation");
  const tail = url.pathname.slice(prefix.length).replace(/^\//, "");
  const outer = config.extensionId
    ? `/extensions/${config.appId}/${config.extensionId}/${tail}`
    : `/t/${config.teamId}/apps/${config.appId}/${tail}`;
  if (config.extensionId)
    url.searchParams.set("installation", config.installationId!);
  const query = url.searchParams.toString();
  return outer + (query ? `?${query}` : "") + url.hash;
}
