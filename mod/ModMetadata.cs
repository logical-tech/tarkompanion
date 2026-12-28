using SPTarkov.Server.Core.Models.Spt.Mod;

namespace Tarkompanion;

public record ModMetadata : IModMetadata
{
    public string ModGuid { get; init; } = Identity.Guid;
    public string Name { get; init; } = "Tarkompanion";
    public string Author { get; init; } = Identity.User;
    public List<string>? Contributors { get; init; }
    public SemanticVersioning.Version Version { get; init; } = new(Identity.Version);
    public SemanticVersioning.Range SptVersion { get; init; } = new("~5.0.1");
    public List<string>? Incompatibilities { get; init; }
    public Dictionary<string, SemanticVersioning.Range>? ModDependencies { get; init; }
    public string? Url { get; init; }
    public string License { get; init; } = "MIT";
    public bool HasPrepatcher { get; init; } = false;
}
