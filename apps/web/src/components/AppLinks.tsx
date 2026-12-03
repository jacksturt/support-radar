/**
 * Discord and Linear links that open the desktop app instead of the website.
 *
 * Both apps register a URL scheme: discord://-/channels/<guild>/<channel>[/<msg>]
 * opens that channel, thread or message in Discord, and linear://<workspace>/issue/<id>
 * opens that issue in Linear. Without the app installed a custom-scheme click
 * does nothing on a computer, so every app link has an "in browser" link next to it.
 *
 * Phones get the https link instead: iOS and Android hand discord.com and
 * linear.app links to the app when it is installed (universal / app links),
 * while a custom scheme without the app shows Safari's "address is invalid"
 * error. There the "in browser" link would be the same link, so it is left out.
 */
import type { ReactNode } from "react";

const DISCORD_WEB = /^https:\/\/(?:www\.|ptb\.|canary\.)?discord\.com\//;
const LINEAR_WEB = /^https:\/\/linear\.app\//;

/** https://discord.com/channels/… → discord://-/channels/… (the app). Anything else is returned unchanged. */
export function discordAppUrl(webUrl: string): string {
  return webUrl.replace(DISCORD_WEB, "discord://-/");
}

/** https://linear.app/<workspace>/issue/… → linear://<workspace>/issue/… (the app). Anything else is returned unchanged. */
export function linearAppUrl(webUrl: string): string {
  return webUrl.replace(LINEAR_WEB, "linear://");
}

/** The app's URL for a Discord or Linear web link; other links are returned unchanged. */
export function appUrl(webUrl: string): string {
  return linearAppUrl(discordAppUrl(webUrl));
}

/** Phones and tablets, where https links already open the installed app. iPadOS reports itself as a Mac with touch. */
export function isPhoneOrTablet(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** What a link should point at: the app's scheme on a computer, the https link on a phone. */
export function appHref(webUrl: string): string {
  return isPhoneOrTablet() ? webUrl : appUrl(webUrl);
}

/**
 * Open a Discord or Linear link in the app without a click on a link (after
 * the bot has made a thread, say). Only on a computer, where it leaves the page
 * as it is; a phone would leave the dashboard, so there the link is tapped instead.
 * Browsers may ignore it once the click that started it is a few seconds old,
 * which is why the link stays on screen.
 */
export function openInApp(webUrl: string): void {
  if (isPhoneOrTablet()) return;
  window.location.href = appUrl(webUrl);
}

/** The visible text of a link's children, for the "in browser" link's accessible name. */
function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

const appName = (webUrl: string) => (LINEAR_WEB.test(webUrl) ? "Linear" : "Discord");

/**
 * A link that opens the app, with a small "in browser" link to the website next
 * to it (computers only). `className` styles the main link.
 */
export function AppLink({
  url,
  children,
  className = "text-sky-300 hover:underline",
  title,
  fallbackClassName = "font-normal text-ink-500 hover:text-ink-300 hover:underline",
  onClick,
}: {
  url: string;
  children: ReactNode;
  className?: string;
  title?: string;
  fallbackClassName?: string;
  /** Runs on a click of either link, alongside the navigation (it must not wait for anything). */
  onClick?: () => void;
}) {
  const app = appName(url);
  const phone = isPhoneOrTablet();
  return (
    <>
      <a href={appHref(url)} onClick={onClick} className={className} title={title ?? `Open it in the ${app} app`} {...(phone ? { target: "_blank", rel: "noreferrer" } : {})}>
        {children}
      </a>
      {!phone && (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          onClick={onClick}
          aria-label={`${textOf(children).replace(/\s*↗\s*$/, "").trim()} in browser`}
          className={fallbackClassName} title={`The same page on ${app === "Linear" ? "linear.app" : "discord.com"}`}>
          in browser
        </a>
      )}
    </>
  );
}

/** "Open in Discord ↗" (the app) with "in browser" (discord.com) beside it. */
export function DiscordLinks({ url, label = "Open in Discord ↗", onClick }: { url: string; label?: string; onClick?: () => void }) {
  return (
    <span className="flex items-center gap-2 font-medium normal-case tracking-normal">
      <AppLink url={url} onClick={onClick}>
        {label}
      </AppLink>
    </span>
  );
}
