# HOMOFY CARDS — MVP Build Plan

## Project identity
- Brand: HOMOFY CARDS
- Domain target: https://www.homofyretails.com
- Positioning: Premium personalized digital greeting cards
- Tagline: Make Every Moment Memorable.
- Core promise: We Design. You Personalize. Download Instantly.

## Safety and deployment rules
- The existing `main` branch is the live HOMOFY RETAILS website. Do not modify it during development.
- All HOMOFY CARDS work belongs on `homofy-cards-development`.
- Do not change the repository's GitHub Pages settings, CNAME, DNS, or production deployment during development.
- Preserve the original website and its assets. Do not delete the old site.
- Promote the new site to production only after user review and explicit approval.

## Customer experience
1. Browse ready-made cards by occasion and style.
2. Open a card product page.
3. Enter only the details requested by that card (for example recipient name, sender name, short message, date, and optional photo).
4. See a live preview with text fitting and wrapping handled automatically.
5. Select the offered output format (PNG / printable PDF / animated format only where supported).
6. Pay through a verified payment flow.
7. Download the finished personalized card immediately after payment verification.

Customers do not get a blank canvas or a complex design editor. HOMOFY creates the complete design; customers only personalize limited fields.

## MVP catalogue
Start with a small, polished catalogue:
- Birthday — funny/cute and elegant/floral
- Anniversary / Romantic
- Christmas
- New Year 2027

Add wedding, baby shower, and other milestone categories after the first launch.

## MVP website sections
- Home / premium hero
- Shop by occasion
- Featured cards
- How it works
- Product detail + personalization preview
- FAQ
- Contact / support
- Legal pages: Terms, Privacy, Refund / Digital Download Policy

## Technical principles
- Keep the first release lightweight, mobile-first, accessible, and SEO-friendly.
- Prefer a static frontend and browser-side rendering for preview/export where feasible.
- Keep high-resolution paid exports locked until payment is verified server-side or by a trusted payment provider callback.
- Never treat a frontend-only success screen or button click as proof of payment.
- If payment integration is not ready, use a clearly labelled waitlist / inquiry or manual order path; do not pretend instant paid downloads are live.
- Avoid customer accounts, admin dashboards, subscriptions, and unnecessary backend complexity in the MVP.

## Launch checks
- Desktop and mobile layout
- All card previews and personalization fields
- Long-name / long-message overflow handling
- Export quality and format correctness
- Payment success, failure, cancellation, and duplicate callback handling (when integrated)
- SEO metadata, sitemap, robots, canonical URL, image alt text
- Accessibility and performance
- Final user approval before production cutover
