import type { Router } from "./core";
import { authRouter } from "./routers/auth";
import { articlesRouter } from "./routers/articles";
import { pageContentRouter } from "./routers/pageContent";
import {
  servicesRouter,
  testimonialsRouter,
  processStepsRouter,
  faqRouter,
  statisticsRouter,
} from "./routers/collections";
import { mediaRouter } from "./routers/media";
import { enquiriesRouter } from "./routers/enquiries";
import { newsletterRouter } from "./routers/newsletter";
import { seoRouter, siteSettingsRouter, adminUsersRouter } from "./routers/settings";
import { analyticsRouter } from "./routers/analytics";
import { errorsRouter } from "./routers/errors";
import { dashboardRouter } from "./routers/dashboard";
import { publishRouter } from "./routers/publish";
import { linkedinRouter } from "./routers/linkedin";
import { recommendationsRouter } from "./routers/recommendations";
import { searchRouter } from "./routers/search";
import { googleRouter } from "./routers/google";
import { notifyRouter } from "./routers/notify";

export const ROUTERS: Record<string, Router> = {
  auth: authRouter,
  dashboard: dashboardRouter,
  articles: articlesRouter,
  pageContent: pageContentRouter,
  services: servicesRouter,
  testimonials: testimonialsRouter,
  processSteps: processStepsRouter,
  faq: faqRouter,
  statistics: statisticsRouter,
  media: mediaRouter,
  enquiries: enquiriesRouter,
  newsletter: newsletterRouter,
  seo: seoRouter,
  siteSettings: siteSettingsRouter,
  adminUsers: adminUsersRouter,
  analytics: analyticsRouter,
  errors: errorsRouter,
  publish: publishRouter,
  linkedin: linkedinRouter,
  recommendations: recommendationsRouter,
  search: searchRouter,
  google: googleRouter,
  notify: notifyRouter,
};

export type RouterName = keyof typeof ROUTERS;
