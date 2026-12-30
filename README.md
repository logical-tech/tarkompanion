# Tarkompanion

Your SPT server in the browser, on PC and phone: stash, flea market, quests, trades between friends, mail, hideout, leaderboard and a live raid map. Made for LAN parties, where everybody plays on the same server.

The site is in English and Italian. It starts in the language of your browser, and everybody can change it from the account menu.

Istruzioni in italiano: [LEGGIMI.md](LEGGIMI.md) (nel repository).

![The stash and the gear of a character](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/stash.png)

More pictures: [kits](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/kits.png), [full loadouts](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/loadout.png), [map](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/map.png), [map in 3D](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/map-3d.png), [flea](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/flea.png), [sign in](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/login.png), [tactical mode](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/tactical.png), [quests](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/quests.png), [hideout](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/hideout.png), [ammo](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/ammo.png), [on a phone](https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/phone.png). They come from a test server: the characters are invented.

## What it does

- **Stash**: look, search, move, split, merge and sell. Laid out like the game: rounds shown on weapons and magazines, several containers open at once in floating windows, a right-click menu on every item. Works with the game closed, or open in the main menu.
- **Gear**: change what your character wears, put plates in armor, swap weapon attachments, load magazines, open ammo packs and sealed cases. The site applies the compatibility rules of the game.
- **Flea market**: buy and list items, with the usual SPT rules (level 15, item limits). One line for each item with its lowest price, then all its offers side by side. Search by item, linked items and required items.
- **Quests**: every quest your traders have for you, with their text, objectives and rewards. Accept them, hand over the items you own, complete them, one by one or all together, and change daily and weekly ones. What has to be done in raid stays in raid, and the page shows how far you are.
- **Story**: the ten story chapters and the four endings, the steps to reach each, the choices that close the others, and how far your character is.
- **Kits**: the best build of every weapon and four full loadouts, worked out from the numbers of your SPT and from what traders and flea sell you right now. Only new items or good used ones too, filters for caliber, sight and suppressor, fire mode, and weapons, sights and backpacks chosen from their pictures. You also choose the magazine and how many spare ones to carry. Your build carries over to the full loadouts. Buy and equip them in one click.
- **Needed items**: what your active quests and the next hideout upgrades still ask for, how many you have, and where each one goes.
- **Ammo**: every round of your SPT version, compared against the armor class you pick, starting from the weapons you own.
- **Trades and gifts** between the players of the server.
- **Mail**: collect everything that fits in the stash with one button.
- **Hideout**: generator, fuel and filters, crafts, building and upgrading areas.
- **Leaderboard** with the statistics SPT keeps in the profiles.
- **Raid loading**: progress and estimated time while the raid loads.
- **Map**: look at any map outside a raid and plan a route between quests, extracts and points of your own. In a raid, where you are, the other players of the server who are in it (with Fika), your extracts, the places and items of your open quests, and your own markers. You can hide yourself, the others or the quests, and show the quests as exact points or as rough areas to search. No bots and no other loot are marked on it, and nothing of it is drawn inside the game.
- **Tactical mode**: in a raid, one page with your health by body part, energy and hydration, effects with the time left, weapons, magazines, medicines and the map in small. Double click a medicine and your character uses it, with the animation and the time it takes in the game.
- **Flares**: press Flare and tap the map, and for 5 seconds a red beam of light rises towards the sky at that point, in your game and in that of every other player in the raid who has the game mod.
- **Weapon pictures** with the attachments that are really on them, drawn by your own game.
- **New profiles**: every edition is in the launcher a second time with `(skip intro)`, which starts from the stash with what finishing the introduction gives. A profile shows up on the site as soon as you make it, and for the first hour it links without a code.
- **Skip the intro**: in the introductory level of a new character, the pause menu has a SKIP INTRO button that takes you to the stash.
- **Several profiles** on one account: link as many characters as you like and switch between them from the menu at the top right.
- **Administration**: one administrator sees every profile and user of the server, links profiles without codes, creates and deletes users and gives them a new password.
- **Updates**: the administrator chooses whether Tarkompanion looks for new versions on GitHub, and whether it installs them by itself. Off until chosen.
- **Who is in the raid**: how many players and scavs are alive, and which bosses, goons and cultists have spawned. Only counts, never the positions of bots.

## Requirements

- SPT 5.0.1 on Windows 64 bit.
- No other mods. Nothing else to install.

## Installation

1. Close Tarkov and the SPT server.
2. Extract the archive into your SPT folder, the one that contains `BepInEx` and `SPT_Runtime`.
3. Start the SPT server. The site opens with it, in a minimized window.
4. Open <http://localhost:3210>, create an account and choose your profile.
5. Read the confirmation code in the in-game messages and type it on the site. A profile made in the last hour needs no code.

Every friend who joins your server needs only the `BepInEx` part of the archive in their own SPT folder. Without it they can still use the site while their game is closed, but not the map.

### Friends on the same network

1. In `SPT_Runtime\SPT_Data\configs\http.json` set `ip` and `backendIp` to `0.0.0.0`.
2. Allow TCP ports 6969 (SPT) and 3210 (Tarkompanion) in the Windows firewall, for the local network only.
3. Friends put `https://YOUR-PC-IP:6969` in their SPT launcher and open `http://YOUR-PC-IP:3210` in the browser.

The site uses plain `http`. Keep it on your home network and do not open it to the internet.

## Settings

`SPT_Runtime\user\mods\Tarkompanion\site\settings.json` is created the first time. Restart the server after a change.

| Setting | Default | Meaning |
| --- | --- | --- |
| `port` | `3210` | Port of the site |
| `openToLan` | `true` | `false` keeps the site on this PC only |
| `language` | `"auto"` | Language of in-game messages to players who have not opened the site yet: `en`, `it`, or `auto` for the language of the server's PC |
| `downloadPictures` | `true` | `false` never downloads item pictures |

### Administrator

`SPT_Runtime\user\mods\Tarkompanion\tarkompanion.json` holds the `email` and `password` (8 to 128 characters) of the administrator. The site creates it with a random password the first time it starts. Sign in with that email. To change them, or if you forgot the password, edit the file and save it: it counts at once. Anybody who can open the file can read the password, so use one just for this and do not share the file.

### Updates

In Administration > Updates the administrator chooses one of three:

- **Never**, which is also how it is until something is chosen: GitHub is not contacted.
- **Only tell me**: looks for a new version when the server starts and every 12 hours, and shows it on that page. It is downloaded only when you press the button.
- **Install by itself**: also downloads it, and puts it in place when you close the SPT server.

The archive has to match the SHA-256 published with the release, and be made for your version of SPT. If one file cannot be replaced, for example because it is open in another program, all of them go back as they were and it is tried again the next time. Accounts and settings are not touched. Only this PC is updated: friends still copy the new `BepInEx` folder by hand.

### Starting with the server

To stop the site from opening with the server, put an empty file named `site.txt` in `SPT_Runtime\user\mods\Tarkompanion`.

## Network and privacy

- The server mod starts one program, `Tarkompanion.Site.exe`, which is the web site. It closes together with the server.
- Two internet services may be contacted. The first is `https://assets.tarkov.dev`, to download the picture of an item the first time it is shown. The request contains the item id and, like any web request, comes from your IP address. Set `downloadPictures` to `false` to turn it off.
- The second is GitHub, only after the administrator has turned on the updates: `https://api.github.com` for the latest release of this project, and `https://github.com` with its download servers for its files. Nothing about your server is sent, not even the version you have. GitHub sees your IP address, like any web site. Choose Never to turn it off.
- The game mod talks only to the SPT server you are playing on. In a raid it sends your own position, that of the other players of the server in the same raid, your extracts, where the objectives of your open quests are, and how many characters of each kind have spawned and are alive, without the positions of bots. While somebody looks at the tactical mode, it also sends your health, effects, medicines, weapons and magazines.
- Out of raids, the game mod draws the pictures of weapons that the site is missing and sends them to that same server, which keeps them in the `looks` folder of the mod. To turn it off, set `DrawForTheSite` to `false` in `BepInEx\config\com.simo.tarkompanion.cfg`. The server mod also reads the item pictures the game has already saved in `SPT_Runtime\user\sptappdata`.
- The sign in page shows the shape of a map your server has measured, in low resolution, with its name. That is the only thing sent to somebody who has not signed in.
- No telemetry, no analytics.
- Accounts, passwords (hashed) and settings stay in `site\data` and `site\settings.json`. Do not share the `data` folder. The administrator's password is also written, readable, in `tarkompanion.json`.

## Good to know

- The first raid on a map measures it: first the whole of it, then finer parts from those near you. What is missing at the end of the raid comes in the next ones there. The page paints it, and the Look button chooses style, shadows, sun, height lines, trees and colours. Next to it you switch between 2D and 3D: drag to move, right button or two fingers to turn and tilt. The number beside it is the room the map takes on the disk of the server. Factory, The Lab and the underground of Ground Zero are drawn as separate floors: the page follows yours, or you pick one. Interchange has the outside and the three floors of the mall. The other outdoor maps show only what is seen from above. Icebreaker has no map.
- During a raid the stash can only be looked at. The one thing you can do from the site is to use a medicine, in the tactical mode.
- The shots to kill on the ammo page are an estimate, made with the armor formulas and a typical plate of each class. Damage, penetration and the rest are the values in your SPT database.
- Needed items do not include quests that ask for a weapon built in a certain way.
- Back up your profiles (`SPT_Runtime\user\profiles`) before installing any mod that changes the stash, this one included.

## Update and uninstall

Tarkompanion can update itself, see [Updates](#updates). To do it by hand, close the game and the server and extract the new archive over the old one. Accounts and settings are kept.

To uninstall, delete `SPT_Runtime\user\mods\Tarkompanion` and `BepInEx\plugins\Tarkompanion`. Your profiles stay as they are. If you registered a `(skip intro)` profile in the launcher, first start the game once with it and make its character: without the mod SPT does not know that edition.

## Building from source

You need [Bun](https://bun.sh) 1.5 and the .NET 10 SDK, on Windows.

```powershell
cd web
bun install --frozen-lockfile
bun run release
```

The archive is written to `release/`. The source is in three folders: `mod/` (server), `client/` (game) and `web/` (site).

## Credits

- The idea of drawing the map from the level itself comes from [Field Tablet](https://github.com/PappySmokePole/FieldTablet) by PappySmokePole. So does the idea of finding the quest places by the names of the zones in the level. The code here is its own.
- Place names from [tarkov.dev](https://github.com/the-hideout/tarkov-dev), MIT, and item pictures from their servers.
- The site is built with Bun, React, Vite, Tailwind CSS, Drizzle and Better Auth. All licences are in `THIRD-PARTY.txt`.

Tarkompanion is released under the MIT licence.
