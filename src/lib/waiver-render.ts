import { sanitizeHtml, escapeHtml } from "./sanitize";
import { formatEventDateForTemplate } from "./dates";

/**
 * Render an event's waiver template with its variables filled in.
 * Used both to display the waiver and (server-side, at submit time) to build
 * the stored `waiverContentSnapshot`, so the legal record is always the text
 * the server showed — never text supplied by the browser.
 */
export function renderWaiverTemplate(event: {
  name: string;
  date: Date | null;
  endDate: Date | null;
  location: string | null;
  waiverTemplate: string | null;
  org: { name: string; waiverTemplate: string };
}): string {
  const templateSource = event.waiverTemplate || event.org.waiverTemplate;
  return sanitizeHtml(
    templateSource
      .replace(/\{\{ORG_NAME\}\}/g, escapeHtml(event.org.name))
      .replace(/\{\{EVENT_NAME\}\}/g, escapeHtml(event.name))
      .replace(/\{\{EVENT_DATE\}\}/g, escapeHtml(formatEventDateForTemplate(event.date, event.endDate)))
      .replace(/\{\{EVENT_LOCATION\}\}/g, escapeHtml(event.location || "TBD"))
      .replace(/\{\{YEAR\}\}/g, new Date().getFullYear().toString())
  );
}
