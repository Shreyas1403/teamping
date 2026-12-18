# TeamPing – Scheduled Reminders for Microsoft Teams

TeamPing is a Chrome extension that sends your reminder messages to a Microsoft Teams chat on a schedule. Set it once, and it sends for you.

**[Get it on the Chrome Web Store](STORE_LINK_HERE)**

![TeamPing vs Teams Schedule send](comparison.png)

## Features
- Send every few hours or once a day
- Overnight schedules (for example 9:30 PM to 6:30 AM)
- Pick the days of the week
- Auto date and time in the message: `{date}`, `{day}`, `{time}`
- Three modes: auto send, ask me first, or remind only
- Pause all, send history, export and import
- 100% private: no servers, all data stays in your browser

## How it works
- **Manifest V3** service worker (`background.js`)
- **Chrome Alarms API** runs the schedule (`schedule.js`)
- **Chrome Scripting API** types and sends the message in Teams on the web
- **Chrome Storage API** keeps reminders on your computer

## Install from source
1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select this folder.

## Privacy
TeamPing does not collect or share any data. [Read the privacy policy](PRIVACY_POLICY_LINK_HERE).

## Copyright
© 2026 Shreyas Dumbhare. All rights reserved.

TeamPing is an independent project and is not affiliated with or endorsed by Microsoft.
