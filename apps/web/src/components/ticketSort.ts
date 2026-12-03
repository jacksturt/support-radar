// The Tickets tab's sort order: "Priority" (the triage order in TicketList) or
// "Newest" (most recently opened ticket first, by the ticket's createdAt). One
// setting for every filter, remembered in this browser like the notification
// prefs and the code-link target. See docs/decisions.md "Ticket sort".
import type { TicketDTO } from "@radar/shared/dto";
import { useState } from "react";

export type TicketSort = "priority" | "newest";
export const TICKET_SORTS: Record<TicketSort, string> = { priority: "Priority", newest: "Newest" };

const KEY = "radar.ticketSort";

function load(): TicketSort {
  try {
    const v = localStorage.getItem(KEY);
    if (v && Object.hasOwn(TICKET_SORTS, v)) return v as TicketSort;
  } catch {
    // storage unavailable
  }
  return "priority";
}

export function useTicketSort(): [TicketSort, (s: TicketSort) => void] {
  const [sort, setSort] = useState<TicketSort>(load);
  const set = (s: TicketSort) => {
    setSort(s);
    try {
      localStorage.setItem(KEY, s);
    } catch {
      // the choice lasts for this page load
    }
  };
  return [sort, set];
}

/**
 * Re-order tickets already in priority order. "Newest" sorts by when the ticket
 * was opened; Array.sort is stable, so tickets opened at the same moment keep
 * their priority order.
 */
export function applyTicketSort(tickets: TicketDTO[], sort: TicketSort): TicketDTO[] {
  if (sort === "priority") return tickets;
  return [...tickets].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
