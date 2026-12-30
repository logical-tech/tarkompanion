# Forge submission notes

What to put in the form of <https://sp-mod.com/>. This file stays in the repository, it is not in the archive.

| Field | Value |
| --- | --- |
| Name | Tarkompanion |
| GUID | `com.simo.tarkompanion` (from `Identity.cs`) |
| Version | `0.31.0` |
| SPT version | `~5.0.1` |
| Licence | MIT |
| Source code | link to the public repository |
| Download | direct link to `Tarkompanion-0.31.0.zip` in the GitHub release |
| VirusTotal | link to the scan of that same zip |
| Dependencies | none |

## Short description

Your SPT server in the browser, on PC and phone: stash, gear, flea, quests, best weapon builds, ammo, trades with friends, mail, hideout and a live raid map. In English and Italian.

## Description

The page can use the whole text of `README.md`: it has the installation steps, the settings, the network disclosure, the uninstall steps and the credits that the guidelines ask for.

## Pictures

They are in `docs/` and the page uses them from `https://raw.githubusercontent.com/logical-tech/tarkompanion/main/docs/<name>.png`. Take them on a clean test server with invented characters: no emails, player names, addresses or codes.

## Version notes, 0.31.0

The version on the Forge before this one is 0.24.0, so the notes cover everything from 0.25.0 on. The full text is in the GitHub release.

## Before publishing

1. Make the archive with `bun run release` in `web/`. Then the map. Play one raid outdoors and one in Factory with this exact version and look at the maps on the site: they are drawn by new code, which only a real raid can try. Look at the quest objectives too, and at the other players in a raid with Fika, and fire a flare.
2. Put the source on GitHub, with exactly the code used for the archive.
3. Upload the zip **and `release/update.json`** to a GitHub release, then the zip to VirusTotal. Without `update.json` the installed copies only tell about the new version, they cannot install it. The two files must be identical: do not build again in between.
4. Turn on the "Cheat-Like Mod Warning" option. The live map marks the other players of the server and the quest objectives, a flare fired from it shines in the game of the whole raid, and the page also tells which bosses have spawned and how many players are alive.
5. SPT 5.0 is still in Bleeding Edge testing: check that the form accepts it.
