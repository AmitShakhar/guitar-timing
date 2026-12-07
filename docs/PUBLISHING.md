# Publishing the phone app: Google Play rules, Israeli advertising law, and similar apps

Researched December 2026. This is a practical checklist, not legal advice; for paid campaigns or monetisation, have an Israeli lawyer check it.

## 1. Google Play: does the app meet the requirements?

| Requirement | Status for this app | What to do |
|---|---|---|
| **Target API level.** New apps and updates must target Android 16 (API 36) from 31 Aug 2026 ([Play help](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en), [Android docs](https://developer.android.com/google/play/requirements/target-sdk)) | ✅ `mobile/patch-android.mjs` sets compile/target SDK 36 (Capacitor 8) | Check it when the first build runs; the workflow prints `targetSdkVersion` |
| **Privacy policy** on a public web page, linked in Play Console and in the app ([User data / Data safety help](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en)) | ⚠️ Written: `privacy.html`, linked in the app footer. **Not hosted yet** | Publish it at a public URL (e.g. GitHub Pages for this repo) and paste that URL into Play Console |
| **Data safety form** | ✅ Answer **"No data collected, no data shared"**. Audio is processed only on the device, which Google says does not need declaring ([source](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en)). Exports go through the share sheet only when the user taps them | Keep it true: adding analytics, crash reporting, ads or accounts changes the answers |
| **Sensitive permission: microphone** | ✅ Used only for the core feature; Android asks at first use; the app explains refusal and the demo player works without it | Mention the microphone in the store description |
| **Target audience and Families policy** | ✅ No ads, no data collection | Choose **13+** as the target audience to stay outside the Families program. If you include under-13s, the Families policy applies: only Families-certified ad SDKs, no advertising ID ([Families policy](https://support.google.com/googleplay/android-developer/answer/9893335?hl=en)) |
| **Content rating questionnaire** | ✅ No violence, user content, chat or purchases | Expect "Everyone" / PEGI 3 |
| **Ads declaration** | ✅ "No, my app does not contain ads" | — |
| **New personal developer account**: a closed test with **at least 12 testers opted in for 14 consecutive days** before production access ([Play help](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en)) | ⚠️ Applies if your account is personal and was created after 13 Nov 2023 | Upload the .aab to a *closed testing* track, invite 12+ people (friends, a guitar group), and keep them opted in for 14 days. Internal testing does not count |
| **Signed release bundle (.aab)** | ⚠️ The workflow builds it once you add the 4 signing secrets (`mobile/README.md`) | Create the upload key; enrol in Play App Signing |
| **Store listing**: name, short and full description, icon 512×512, feature graphic 1024×500, at least 2 phone screenshots | ⚠️ The icon exists (`icon-512.png`) | Take screenshots on a phone; make the feature graphic |
| **Honest claims** in the listing (Play metadata policy, and Israeli consumer law below) | ⚠️ The README's "median error 0.02 ms" is measured **against the demo player**, not a real guitar and phone | In marketing, say "measures each note to the millisecond after auto-sync"; don't promise 0.02 ms |
| **App id** `io.github.amitshakhar.guitartiming` | ⚠️ Permanent after the first upload | Change it in `capacitor.config.json` now if you want a different one |
| **App name** "Timing Trainer" | ⚠️ Generic; other apps use similar names | Search Play first; consider a more distinctive name, e.g. "Timing Trainer for Guitar" |

**If you add ads later (AdMob):** update the Data safety form (device/advertising ID collected and shared with Google),
the privacy policy, and the content rating's ads answer. Show ads only outside takes, since an ad during a take ruins
the timing. Follow the AdMob program policies ([AdMob](https://support.google.com/admob/answer/6223431?hl=en)).
Ads in a children's audience need Families-certified SDKs.

## 2. Advertising the app in Israel

Most of this is from Israeli law-firm commentary rather than the statute text; check current wording before a campaign.

**Spam law: Communications Law, section 30A** ([overview](https://dwo.co.il/israel-anti-spam-law-digital-marketing/), [2026 summary](https://otok.io/en/articles/email-marketing-compliance))
- Promotional email, SMS, WhatsApp, automated calls and fax need the recipient's **prior, explicit consent**
  (an "existing customer" exception exists, with strict cumulative conditions).
- Each message must say **"פרסומת"** at the start (in the email subject line too), give the sender's name and
  contact details, and offer a free, easy way to opt out.
- Courts may award **up to ₪1,000 per message** without proof of harm; class actions are common.
- In practice: build a mailing list only with an opt-in checkbox and keep proof of consent. Don't message guitar
  teachers or groups cold, even one by one, unless it's a one-time request for consent to a business.

**Misleading and hidden advertising: Consumer Protection Law** ([Pearl Cohen on the Attorney General's position](https://www.pearlcohen.com/israeli-attorney-general-celebritys-advertisement-on-social-media-platforms-must-be-disclosed/), [Lexology](https://www.lexology.com/library/detail.aspx?g=104fb191-761f-4ca5-86c1-41d8f80f03f2))
- An ad must not mislead, and an ad made to look like it isn't an ad counts as misleading.
- If you pay or give anything to an influencer or a guitar teacher for a post, it must be **clearly marked as an ad**
  (e.g. "פרסומת" / "בשיתוף פעולה בתשלום"). Tagging your brand isn't enough. Liability can be civil and criminal.
- Claims must be true and provable: "free", "no account", "audio never leaves your phone" are true today; accuracy claims need care (see above).

**Privacy: Protection of Privacy Law, Amendment 13** (in force 14 Aug 2025; [Library of Congress](https://www.loc.gov/item/global-legal-monitor/2025-11-17/israel-amendment-to-privacy-protection-law-goes-into-effect/), [IAPP](https://iapp.org/news/a/israel-marks-a-new-era-in-privacy-law-amendment-13-ushers-in-sweeping-reform))
- Wider notice duties when you collect personal data, and courts may award up to ₪10,000 without proof of damage.
- The app collects nothing, so this mainly matters for a mailing list, a website form or analytics you add for
  marketing. Tell people what you collect and why, and keep it secure.

**Paid ads on Google, Meta or TikTok** follow each platform's ad policies on top of the above.
App-install ads must show the real app, and the store listing must match the ad.

## 3. Similar apps

| App | Platform | Overlap | Difference from this app |
|---|---|---|---|
| [CHECK-O-MATIC](https://mx-pro.de/en/check-o-matic/) (mx-pro) | Web / desktop | Detects guitar attacks; shows ahead / on / behind the beat in real time | Closest competitor. No rhythm reading or user-written rhythms found |
| [Practify Guitar Rhythm Trainer](https://practify.app/rhythm-trainer) | Web | Records you with a metronome; timing in ms | Scale practice focus |
| [Metronome Hero](https://apps.apple.com/us/app/-/id6759626022) | iOS (paid, basic free) | Listens to your instrument; early / late / on | iPhone only |
| [Coryvo: Rhythm Trainer](https://play.google.com/store/apps/details?id=com.coryvo.learn) | Android, iOS | Random rhythms, cursor, recording mode scores accuracy | Ear and reading trainer; less per-note ms analysis |
| [Rhythm Sight Reading Trainer](https://apps.apple.com/app/id396302174) | iOS | Rhythm reading with mic input (claps, instrument) | No latency calibration or ms breakdown found |
| [SightReader](https://play.google.com/store/apps/details?id=app.sightreader) ([timing page](https://sightreader.app/sight-reading-app-that-scores-your-timing)) | Android, iOS | Scores each note's timing, average tendency in ms | Piano and pitch focus |
| [SnapRhythm](https://snaprhythm.net/en), [MusePulse](https://musepulse.app/) | Web | Metronome with mic or tap timing accuracy | Simpler tools |

**What sets this app apart:** auto-sync latency calibration, per-note ms on a zoomable timeline,
breakdowns by beat and by position in the beat, click-gap bars, endless reading music, writing your own rhythms,
works offline, free, and no data collected. There is a real market, but the niche has several established tools,
so the store listing should lead with these differences. Prices and current availability were not checked.
