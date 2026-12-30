using SPTarkov.Server.Core.Models.Common;

namespace Tarkompanion;

/// <summary>How far a player is in the story. The page has the texts: SPT has no names for most of its steps.</summary>
public partial class QuestDesk
{
    public Task<object> GetStory(MongoId profileId, CancellationToken cancellationToken)
    {
        return actions.Alone(
            () =>
            {
                var pmc = actions.GetPmc(profileId);
                return new
                {
                    // The kept statuses are few, the rest has never been started
                    Quests = (pmc.Quests ?? [])
                        .DistinctBy(status => status.QId)
                        .Where(status => templateTable.Quests.TryGetValue(status.QId, out var quest) && (quest.IsStoryQuest == true || quest.NotDisplayedQuest == true))
                        .ToDictionary(status => status.QId.ToString(), status => (int)status.Status),
                    Others = (pmc.Quests ?? []).Where(status => status.Status == SPTarkov.Server.Core.Models.Enums.QuestStatusEnum.Success).Select(status => status.QId.ToString()).Distinct().ToList(),
                    Variables = (pmc.Variables ?? []).Keys.ToDictionary(id => id.ToString(), id => story.GetVariableValue(pmc, id)),
                    Endings = (pmc.Ending?.Achieved ?? []).Select(id => id.ToString()).ToList(),
                    Achievements = (pmc.Achievements ?? []).Keys.Select(id => id.ToString()).ToList(),
                };
            },
            cancellationToken
        );
    }
}
