# Tarkompanion

Your SPT server in the browser, on PC and phone: stash, flea market, trades between friends, mail, hideout, leaderboard and a live raid map. Made for LAN parties, where everybody plays on the same server.

The site is in English and Italian. It starts in the language of your browser, and everybody can change it from the account menu.

Istruzioni in italiano: [LEGGIMI.md](LEGGIMI.md) (nel repository).

## What it does

- **Stash**: look, search, move, split, merge and sell. Laid out like the game: rounds shown on weapons and magazines, several containers open at once in floating windows, a right-click menu on every item. Works with the game closed, or open in the main menu.
- **Gear**: change what your character wears, put plates in armor, swap weapon attachments, load magazines, open ammo packs and sealed cases. The site applies the compatibility rules of the game.
- **Flea market**: buy and list items, with the usual SPT rules (level 15, item limits). Search by item, linked items and required items.
- **Needed items**: what your active quests and the next hideout upgrades still ask for, how many you have, and where each one goes.
- **Ammo**: every round of your SPT version, compared against the armor class you pick, starting from the weapons you own.
- **Trades and gifts** between the players of the server.
- **Mail**: collect everything that fits in the stash with one button.
- **Hideout**: generator, fuel and filters, crafts, building and upgrading areas.
- **Leaderboard** with the statistics SPT keeps in the profiles.
- **Raid loading**: progress and estimated time while the raid loads.
- **Map**: where you are during a raid, the other players of the server who are in it (with Fika), your extracts, the places and items of your open quests, and your own markers. You can hide yourself, the others or the quests, and show the quests as exact points or as rough areas to search. No bots and no other loot are marked on it, and nothing of it is drawn inside the game.
- **Flares**: press Flare and tap the map, and for 5 seconds a red beam of light rises towards the sky at that point, in your game and in that of every other player in the raid who has the game mod. It is the only thing shown inside the game.
- **Who is in the raid**: how many players and scavs are alive, and which bosses, goons and cultists have spawned. Only counts, never the positions of bots.

## Requirements

- SPT 5.0.1 on Windows 64 bit.
- No other mods. Nothing else to install.

## Installation

1. Close Tarkov and the SPT server.
2. Extract the archive into your SPT folder, the one that contains `BepInEx` and `SPT_Runtime`.
3. Start the SPT server. The site opens with it, in a minimized window.
4. Open <http://localhost:3210>, create an account and choose your profile.
5. Read the confirmation code in the in-game messages and type it on the site.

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

To stop the site from opening with the server, put an empty file named `site.txt` in `SPT_Runtime\user\mods\Tarkompanion`.

## Network and privacy

- The server mod starts one program, `Tarkompanion.Site.exe`, which is the web site. It closes together with the server.
- The only internet address contacted is `https://assets.tarkov.dev`, to download the picture of an item the first time it is shown. The request contains the item id and, like any web request, comes from your IP address. Set `downloadPictures` to `false` to turn it off.
- The game mod talks only to the SPT server you are playing on. In a raid it sends your own position, that of the other players of the server in the same raid, your extracts, where the objectives of your open quests are, and how many characters of each kind have spawned and are alive, without the positions of bots.
- No telemetry, no analytics, no update checks.
- Accounts, passwords (hashed) and settings stay in `site\data` and `site\settings.json`. Do not share the `data` folder.

## Good to know

- The first raid on a map draws it, which takes a little while. Later raids use the saved picture. Factory, The Lab and the underground of Ground Zero are drawn as separate floors: the page follows yours, or you pick one. The other outdoor maps show only what is seen from above. Icebreaker has no map.
- During a raid the stash can only be looked at.
- The shots to kill on the ammo page are an estimate, made with the armor formulas and a typical plate of each class. Damage, penetration and the rest are the values in your SPT database.
- Needed items do not include quests that ask for a weapon built in a certain way.
- Back up your profiles (`SPT_Runtime\user\profiles`) before installing any mod that changes the stash, this one included.

## Update and uninstall

To update, close the game and the server and extract the new archive over the old one. Accounts and settings are kept.

To uninstall, delete `SPT_Runtime\user\mods\Tarkompanion` and `BepInEx\plugins\Tarkompanion`. Your profiles stay as they are.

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
