using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using SPTarkov.Common.Models.Logging;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using Path = System.IO.Path;

namespace Tarkompanion;

/// <summary>
///     Pictures of items as they are built, with the scope, the stock and the magazine that are on them. The game draws one the first
///     time it shows an item and keeps it in a folder of this server, under a number made from the item and its parts. The same number
///     is made here, step by step as the game does (IconsHash in its code). What is missing is asked to the game of the player, when
///     it is open: it draws one at a time and sends it here, where it is kept in the folder of the mod.
/// </summary>
/// <summary>A picture to draw: of an item of the player, or of parts to put together, the first of which holds the others</summary>
public sealed record WantedLook(string Look, string? ItemId, List<LookPart>? Parts);

public sealed record LookPart(string Id, string Tpl, string? Parent, string? Slot);

[Injectable(InjectionType.Singleton)]
public class LookStore(ISptLogger<LookStore> logger, Gunsmith gunsmith)
{
    private static readonly MongoId _magazine = new("5448bc234bdc2d3c308b4569");
    private static readonly MongoId _weapon = new("5422acb9af1c889c16000029");
    private static readonly string _folder = Path.GetFullPath(Path.Combine("user", "sptappdata", "live"));

    private static readonly string _drawn = Path.Combine(Path.GetDirectoryName(typeof(LookStore).Assembly.Location)!, "looks");
    private static readonly TimeSpan _wait = TimeSpan.FromSeconds(20);
    private static readonly byte[] _signature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    private const int MostWanted = 300;
    private const int MostTries = 2;
    private const int MostBytes = 2 * 1024 * 1024;

    /// <summary>The game of a player and what it has to draw, the most urgent first</summary>
    private sealed class Desk
    {
        public readonly LinkedList<WantedLook> Wanted = [];
        public readonly Dictionary<string, int> Tries = [];
        public string? Given;
        public DateTime GivenAt;
        public DateTime LastSeen;
        public int Waiting;
        public TaskCompletionSource Ring = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    private readonly ConcurrentDictionary<MongoId, Desk> _desks = new();
    private readonly Lock _lock = new();
    private Dictionary<string, int> _files = [];
    private DateTime _read;

    /// <summary>The number of the picture, for a weapon or an item with parts, when the game has drawn it. If not, it is asked for.</summary>
    public string? Find(MongoId profileId, Item item, ILookup<string, Item> children)
    {
        var template = gunsmith.Get(item.Template);
        if (template?.Properties is not { } properties)
        {
            return null;
        }

        // The game draws the others always the same, so the usual picture does
        var hasParts = properties.HideEntrails != true && children[item.Id.ToString()].Any(child => child.Location?.Value is null);
        if (!hasParts && !gunsmith.Is(template, _weapon))
        {
            return null;
        }

        var look = GetLook(item, children);
        if (IsDrawn(look))
        {
            return look;
        }

        Want(profileId, new WantedLook(look, item.Id.ToString(), null), false);
        return null;
    }

    /// <summary>The number of the picture of a weapon that is only planned, without rounds in it</summary>
    public (string Look, List<LookPart> Parts) Plan(Node tree)
    {
        List<Item> items = [];
        void Add(Node node, Item? parent, string? slot)
        {
            var item = new Item { Id = new MongoId(), Template = node.Tpl, ParentId = parent?.Id.ToString(), SlotId = slot };
            items.Add(item);
            foreach (var (name, child) in node.Slots)
            {
                Add(child, item, name);
            }
        }

        Add(tree, null, null);
        var look = GetLook(items[0], items.Where(item => item.ParentId is not null).ToLookup(item => item.ParentId!));
        return (look, items.Select(item => new LookPart(item.Id.ToString(), item.Template.ToString(), item.ParentId, item.SlotId)).ToList());
    }

    private string GetLook(Item item, ILookup<string, Item> children)
    {
        return unchecked(17 ^ Mix(item, children, 1)).ToString();
    }

    public bool IsDrawn(string look)
    {
        return GetPicture(look) is not null;
    }

    /// <summary>Put it among those to draw. True when a game is there to do it.</summary>
    public bool Want(MongoId profileId, WantedLook wanted, bool isUrgent)
    {
        var desk = _desks.GetOrAdd(profileId, _ => new Desk());
        lock (desk)
        {
            if (desk.Tries.GetValueOrDefault(wanted.Look) < MostTries && desk.Given != wanted.Look)
            {
                var known = desk.Wanted.FirstOrDefault(one => one.Look == wanted.Look);
                if (known is null || isUrgent)
                {
                    if (known is not null)
                    {
                        desk.Wanted.Remove(known);
                    }

                    if (isUrgent)
                    {
                        desk.Wanted.AddFirst(wanted);
                    }
                    else
                    {
                        desk.Wanted.AddLast(wanted);
                    }

                    if (desk.Wanted.Count > MostWanted)
                    {
                        desk.Wanted.RemoveLast();
                    }

                    desk.Ring.TrySetResult();
                }
            }

            return IsDrawing(desk, wanted.Look);
        }
    }

    /// <summary>Whether a picture is about to come</summary>
    public bool IsDrawing(MongoId profileId, string look)
    {
        if (!_desks.TryGetValue(profileId, out var desk))
        {
            return false;
        }

        lock (desk)
        {
            return IsDrawing(desk, look);
        }
    }

    private static bool IsDrawing(Desk desk, string look)
    {
        var now = DateTime.UtcNow;
        var isGiven = desk.Given == look && now - desk.GivenAt < _wait;
        return isGiven || (desk.Waiting > 0 || now - desk.LastSeen < _wait) && desk.Wanted.Any(one => one.Look == look);
    }

    /// <summary>Hold the request of a game until there is something to draw. Nothing means to ask again.</summary>
    public async Task<WantedLook?> WaitForWanted(MongoId profileId, CancellationToken cancellationToken)
    {
        var desk = _desks.GetOrAdd(profileId, _ => new Desk());
        Task ring;
        lock (desk)
        {
            desk.LastSeen = DateTime.UtcNow;
            if (Take(desk) is { } wanted)
            {
                return wanted;
            }

            if (desk.Ring.Task.IsCompleted)
            {
                desk.Ring = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            }

            desk.Waiting++;
            ring = desk.Ring.Task;
        }

        try
        {
            await ring.WaitAsync(_wait, cancellationToken);
        }
        catch (TimeoutException)
        {
            return null;
        }
        finally
        {
            lock (desk)
            {
                desk.Waiting--;
                desk.LastSeen = DateTime.UtcNow;
            }
        }

        lock (desk)
        {
            return Take(desk);
        }
    }

    private WantedLook? Take(Desk desk)
    {
        desk.Given = null;
        while (desk.Wanted.First is { } first)
        {
            desk.Wanted.RemoveFirst();
            // It may have come from the game's own folder in the meantime
            if (IsDrawn(first.Value.Look))
            {
                continue;
            }

            desk.Given = first.Value.Look;
            desk.GivenAt = DateTime.UtcNow;
            desk.Tries[first.Value.Look] = desk.Tries.GetValueOrDefault(first.Value.Look) + 1;
            return first.Value;
        }

        return null;
    }

    /// <summary>Only the picture that was asked for is taken. An empty one means it could not be drawn.</summary>
    public async Task<bool> Save(MongoId profileId, string look, Stream body, CancellationToken cancellationToken)
    {
        if (!_desks.TryGetValue(profileId, out var desk))
        {
            return false;
        }

        lock (desk)
        {
            if (desk.Given != look)
            {
                return false;
            }
        }

        using var picture = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await body.ReadAsync(buffer, cancellationToken)) > 0)
        {
            picture.Write(buffer, 0, read);
            if (picture.Length > MostBytes)
            {
                return false;
            }
        }

        var isPicture = picture.GetBuffer().AsSpan(0, (int)picture.Length).StartsWith(_signature);
        if (isPicture)
        {
            Directory.CreateDirectory(_drawn);
            var path = Path.Combine(_drawn, $"{look}.png");
            var draft = $"{path}.{Guid.NewGuid():N}.tmp";
            await File.WriteAllBytesAsync(draft, picture.ToArray(), cancellationToken);
            File.Move(draft, path, true);
        }

        lock (desk)
        {
            if (desk.Given == look)
            {
                desk.Given = null;
            }
        }

        return isPicture || picture.Length == 0;
    }

    public string? GetPicture(string look)
    {
        // It becomes the name of a file
        if (!int.TryParse(look, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var number) || number.ToString(CultureInfo.InvariantCulture) != look)
        {
            return null;
        }

        var sent = Path.Combine(_drawn, $"{look}.png");
        return File.Exists(sent) ? sent
            : ReadIndex().TryGetValue(look, out var file) && Path.Combine(_folder, $"{file}.png") is var path && File.Exists(path) ? path
            : null;
    }

    private Dictionary<string, int> ReadIndex()
    {
        lock (_lock)
        {
            var path = Path.Combine(_folder, "index.json");
            try
            {
                // An absent file has a date too, always the same
                var written = File.GetLastWriteTimeUtc(path);
                if (written != _read)
                {
                    _files = File.Exists(path) ? JsonSerializer.Deserialize<Dictionary<string, int>>(File.ReadAllText(path)) ?? [] : [];
                    _read = written;
                }
            }
            catch (Exception exception) when (exception is IOException or JsonException or UnauthorizedAccessException)
            {
                // The game may be writing it: what was known still holds
                logger.Debug($"[Tarkompanion] pictures of the game not read: {exception.Message}");
            }

            return _files;
        }
    }

    private int Mix(Item item, ILookup<string, Item> children, int seed)
    {
        unchecked
        {
            var properties = gunsmith.Get(item.Template)?.Properties;
            var inside = children[item.Id.ToString()].ToList();
            var hash = GetOwn(item, inside) * seed;
            if (properties is null || properties.HideEntrails == true)
            {
                return hash;
            }

            seed *= 6529;
            var place = 0;
            foreach (var child in inside.OrderBy(child => child.Location?.Value is { } index and not ItemLocation ? Convert.ToInt32(index) : 0))
            {
                var next = (GetHash(child.SlotId ?? "") * 2777 + GetHash(item.Template) * 7901) ^ seed;
                if (child.SlotId == "cartridges")
                {
                    next ^= ++place * 2879;
                }

                hash ^= Mix(child, children, next);
            }

            return hash;
        }
    }

    private int GetOwn(Item item, List<Item> inside)
    {
        var hash = GetHash(item.Template);
        var template = gunsmith.Get(item.Template);
        if (template?.Properties is not { } properties)
        {
            return hash;
        }

        if (properties.HasHinge == true || item.Upd?.Togglable is not null)
        {
            hash ^= item.Upd?.Togglable?.On == true ? 24 : 23;
        }

        if (properties.Foldable == true)
        {
            hash ^= item.Upd?.Foldable?.Folded == true ? 48 : 46;
        }

        if (gunsmith.Is(template, _magazine))
        {
            var rounds = inside.Where(child => child.SlotId == "cartridges").Sum(child => (int)(child.Upd?.StackObjectsCount ?? 1));
            hash ^= GetVisible(properties.VisibleAmmoRangesString, rounds) * 4 + 92;
        }

        return hash;
    }

    /// <summary>How many rounds can be told apart from outside: ranges as "1-2;5-30"</summary>
    private static int GetVisible(string? text, int rounds)
    {
        var last = 0;
        foreach (var range in (string.IsNullOrEmpty(text) ? "1-2" : text).Split(';', StringSplitOptions.RemoveEmptyEntries))
        {
            var ends = range.Split('-');
            if (!int.TryParse(ends[0], out var from) || !int.TryParse(ends[^1], out var to))
            {
                continue;
            }

            if (rounds < from)
            {
                return last == 0 ? from : last;
            }

            if (rounds <= to)
            {
                return rounds;
            }

            last = to;
        }

        return last;
    }

    private static int GetHash(MongoId id)
    {
        var text = id.ToString();
        int Read(int start)
        {
            return unchecked((int)Convert.ToUInt32(text.Substring(start, 8), 16));
        }

        return unchecked(Read(0) ^ Read(8) * 3637 ^ Read(16) * 5807);
    }

    /// <summary>Of a text, as in the game: that of .NET changes at every start</summary>
    private static int GetHash(string text)
    {
        unchecked
        {
            var (first, second) = (5381, 5381);
            for (var i = 0; i < text.Length; i += 2)
            {
                first = first * 33 ^ text[i];
                if (i + 1 < text.Length)
                {
                    second = second * 33 ^ text[i + 1];
                }
            }

            return first + second * 1566083941;
        }
    }
}
