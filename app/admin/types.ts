/* The contract between the dashboard shell and every section.

   One shape for all of them, so a section can be added, moved between groups
   or removed without touching anything but the navigation table. */

export type SectionId =
  | "dashboard"
  | "analytics"
  | "articles"
  | "pageText"
  | "services"
  | "testimonials"
  | "processSteps"
  | "media"
  | "enquiries"
  | "newsletter"
  | "seo"
  | "siteSettings"
  | "account"
  /* Reachable from the quick search and nowhere else: an error log is for
     whoever maintains the site, not for whoever writes it. */
  | "errorLog";

/** `true` confirmed · `"alt"` the second action · `false` cancelled or dismissed. */
export type ConfirmAnswer = boolean | "alt";

export type ConfirmFn = (
  message: string,
  opts?: {
    confirmLabel?: string;
    cancelLabel?: string;
    /** Adds a second action. Escape and the ✕ never trigger it. */
    altLabel?: string;
    danger?: boolean;
  }
) => Promise<ConfirmAnswer>;

export type SectionProps = {
  /** Show a transient message. `bad` renders as an error and does not auto-dismiss. */
  toast: (message: string, kind?: "ok" | "bad") => void;
  confirm: ConfirmFn;
  /** Navigate. `intent` is a one-shot hint for the destination section, e.g.
   *  "open:12" from a search hit. It reaches that section's first render after
   *  the call and is cleared right after, so coming back later starts clean. */
  goTo: (section: SectionId, intent?: string) => void;
  /** Bumped when the header's "new" button is pressed, so a section can open
   *  its editor without the shell knowing what that editor is. */
  newNonce: number;
  /** Ask the shell to refresh sidebar badges after a write. */
  onCountsChanged: () => void;
  role: "owner" | "editor";
  /** A one-shot hint for this section: "linkedin-paste" from the
   *  /admin#linkedin-paste bookmark, or whatever goTo() was given. Present on
   *  the first render after the navigation only. */
  intent?: string | null;
  /** Runs the same preview-and-confirm flow as the header's publish button. */
  publishNow: () => Promise<void>;
  /** What is waiting to go live. Null until the first status call returns. */
  publishState: { lastPublishedAt: string | null; pendingChanges: number } | null;
};

export type Counts = {
  articles: number;
  drafts: number;
  enquiriesAwaiting: number;
  openErrors: number;
  pendingRecommendations: number;
  /** LinkedIn posts not yet turned into articles. */
  linkedinNew: number;
  scheduled: number;
};
