using System.Collections.Concurrent;
using SPTarkov.Common.Models.Logging;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Controllers;
using SPTarkov.Server.Core.DI;
using SPTarkov.Server.Core.Helpers.Profile;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Profile;
using SPTarkov.Server.Core.Models.Eft.Quests;
using SPTarkov.Server.Core.Models.Spt.Config;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Servers;
using SPTarkov.Server.Core.Services.InRaid;
using SPTarkov.Server.Core.Services.Locales;
using SPTarkov.Server.Core.Utils;

namespace Tarkompanion;

/// <summary>
///     The launcher lets a new profile choose only an edition, from a list the server gives it. So each edition is there twice,
///     the second time without the introduction. Before the profiles are read, or one waiting for its character would have an
///     edition that nobody knows.
/// </summary>
[Injectable(InjectionType.Singleton, TypePriority = OnLoadOrder.SaveCallbacks - 1)]
public class ShortEditions(
    ISptLogger<ShortEditions> logger,
    TemplateTable templateTable,
    ServerLocalisationService localisation,
    CoreConfig coreConfig
) : IOnLoad
{
    public const string Suffix = " (skip intro)";
    private const string SkipFlag = "skipTutorial";

    public Task OnLoadAsync(CancellationToken cancellationToken)
    {
        // New profiles must be possible even if this goes wrong
        try
        {
            Add();
        }
        catch (Exception exception)
        {
            logger.Error($"[Tarkompanion] no editions without the introduction: {exception}");
        }

        return Task.CompletedTask;
    }

    /// <summary>The name of the edition it is a copy of, or nothing when it is an ordinary one</summary>
    public static string? GetPlain(string? edition)
    {
        return edition?.EndsWith(Suffix, StringComparison.Ordinal) == true ? edition[..^Suffix.Length] : null;
    }

    private void Add()
    {
        var hidden = coreConfig.Features.CreateNewProfileTypesBlacklist;
        var italian = localisation.ServerLocale.StartsWith("it", StringComparison.OrdinalIgnoreCase);
        var note = italian
            ? "Senza introduzione: si parte dallo stash, con l'esperienza e gli sblocchi di chi l'ha finita."
            : "Without the introduction: you start from the stash, with the experience and unlocks of who finished it.";

        // The launcher keeps the order, and each copy belongs next to its edition
        var editions = templateTable.Profiles.ToList();
        templateTable.Profiles.Clear();
        foreach (var (name, edition) in editions)
        {
            templateTable.Profiles[name] = edition;
            var flags = edition.CustomFlags ?? [];
            if (GetPlain(name) is not null || flags.GetValueOrDefault(SkipFlag) || hidden.Contains(name, StringComparer.OrdinalIgnoreCase))
            {
                continue;
            }

            templateTable.Profiles.TryAdd(
                name + Suffix,
                edition with
                {
                    // SPT shows a key it does not know as it is
                    DescriptionLocaleKey = $"{localisation.GetText(edition.DescriptionLocaleKey ?? name)}\n\n{note}",
                    CustomFlags = new Dictionary<string, bool>(flags) { [SkipFlag] = true },
                }
            );
        }
    }
}

/// <summary>Gives a character made without the introduction what the end of it gives</summary>
[Injectable(InjectionType.Singleton)]
public class IntroGift(
    ISptLogger<IntroGift> logger,
    SaveServer saveServer,
    ProfileHelper profileHelper,
    QuestController questController,
    LocationLifecycleService raids,
    GlobalTable globalTable,
    InRaidConfig raidConfig
)
{
    private readonly ConcurrentDictionary<MongoId, bool> _due = new();

    /// <summary>SPT looks at the name of the edition while it makes the character, and it must be one it knows</summary>
    public void Prepare(MongoId profileId)
    {
        if (saveServer.ProfileExists(profileId) && saveServer.GetProfile(profileId).ProfileInfo is { } info && ShortEditions.GetPlain(info.Edition) is { } plain)
        {
            info.Edition = plain;
            _due[profileId] = true;
        }
    }

    public async Task Give(MongoId profileId, CancellationToken cancellationToken)
    {
        var profile = _due.ContainsKey(profileId) ? saveServer.GetProfile(profileId) : null;
        if (profile?.SptData is null || profile.CharacterData?.PmcData is not { Info: not null } pmc)
        {
            return;
        }

        _due.TryRemove(profileId, out _);
        profile.SptData.TutorialCompleted = true;
        try
        {
            foreach (var template in profileHelper.MarkCompletableItemsFound(pmc, raidConfig.TutorialCompletableItems).Keys)
            {
                pmc.Encyclopedia ??= [];
                pmc.Encyclopedia.TryAdd(template, false);
            }

            pmc.Info.Experience = (pmc.Info.Experience ?? 0) + raidConfig.TutorialExperience;
            pmc.Info.Level = profileHelper.GetLevelFromExperience(pmc.Info.Experience.Value);
            raids.AddTutorialSkillPoints(pmc);

            // Reading the list starts the first chapter and its first step, the introduction
            questController.GetClientQuests(profileId);
            raids.CompleteTutorialQuestConditions(pmc);
            questController.CompleteStoryQuest(profileId, new CompleteStoryQuestRequest { QuestId = new MongoId(globalTable.Configuration.Tutorial.TutorAutoStartQuestId) });
            logger.Info($"[Tarkompanion] {pmc.Info.Nickname} starts without the introduction");
        }
        catch (Exception exception)
        {
            // The character is there and can play. What is missing comes with a first raid on Ground Zero.
            logger.Error($"[Tarkompanion] the introduction was skipped, but not all it gives was given: {exception}");
        }

        await saveServer.SaveProfileAsync(profileId, cancellationToken);
    }
}

/// <summary>SPT runs all the routers of an address, one after the other: this one before its own</summary>
[Injectable(TypePriority = OnLoadOrder.Routers - 1)]
public class BeforeCharacterRouter(JsonUtil jsonUtil, IntroGift gift)
    : StaticRouter(
        jsonUtil,
        [
            new RouteAction<ProfileCreateRequestData>(
                "/client/game/profile/create",
                (_, _, sessionId, output, _) =>
                {
                    gift.Prepare(sessionId);
                    return new ValueTask<string>(output ?? "");
                }
            ),
        ]
    ) { }

/// <summary>And this one after it, passing on the answer of SPT</summary>
[Injectable(TypePriority = OnLoadOrder.Routers + 1)]
public class AfterCharacterRouter(JsonUtil jsonUtil, IntroGift gift)
    : StaticRouter(
        jsonUtil,
        [
            new RouteAction<ProfileCreateRequestData>(
                "/client/game/profile/create",
                async (_, _, sessionId, output, cancellationToken) =>
                {
                    await gift.Give(sessionId, cancellationToken);
                    return output ?? "";
                }
            ),
        ]
    ) { }

/// <summary>All the profiles, also those just made in the launcher. They have no character until the game makes one.</summary>
[Injectable]
public class Roster(SaveServer saveServer)
{
    private const int Minutes = 60;

    public object GetList()
    {
        var since = DateTimeOffset.UtcNow.AddMinutes(-Minutes).ToUnixTimeSeconds();
        return saveServer
            .GetProfiles()
            .Select(entry =>
            {
                var info = entry.Value.ProfileInfo;
                var pmc = entry.Value.CharacterData?.PmcData?.Info;
                var hasCharacter = !string.IsNullOrEmpty(pmc?.Nickname);
                return new
                {
                    Id = entry.Key.ToString(),
                    Name = info?.Username ?? "",
                    Edition = ShortEditions.GetPlain(info?.Edition) ?? info?.Edition ?? "",
                    SkipsIntro = ShortEditions.GetPlain(info?.Edition) is not null,
                    HasCharacter = hasCharacter,
                    Nickname = hasCharacter ? pmc!.Nickname : null,
                    Level = hasCharacter ? pmc!.Level : null,
                    // An id begins with the second it was made in
                    IsNew = Convert.ToInt64(entry.Key.ToString()[..8], 16) >= since,
                };
            })
            // Fika makes some for its servers without a player
            .Where(profile => !profile.Name.StartsWith("headless_", StringComparison.OrdinalIgnoreCase))
            .ToList();
    }
}
