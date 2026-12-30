using System.Buffers.Binary;
using System.IO.Compression;

namespace Tarkompanion.Client.Map;

/// <summary>What a sheet shows, which tells the page how to paint it</summary>
internal enum SheetKind : byte
{
    Open,
    Floor,
    Under,
}

/// <summary>
///     Sheets as the page reads them, see mapSheet.ts there. No colours: those are chosen on the page. Heights are in
///     centimetres from the lowest, each as its difference from the one above, which packs well.
/// </summary>
internal static class SheetFile
{
    private const float PerMetre = 100f;

    /// <summary>Ground is the height of a floor, and counts for nothing elsewhere</summary>
    public static byte[] Write(IReadOnlyList<(Sheet Sheet, SheetKind Kind, float Ground)> sheets)
    {
        using var file = new MemoryStream();
        using (var packer = new GZipStream(file, CompressionLevel.Optimal, true))
        {
            Span<byte> start = stackalloc byte[8];
            "TKM1"u8.CopyTo(start);
            BinaryPrimitives.WriteUInt16LittleEndian(start[4..], (ushort)sheets.Count);
            packer.Write(start);
            foreach (var (sheet, kind, ground) in sheets)
            {
                Write(packer, sheet, kind, ground);
            }
        }

        return file.ToArray();
    }

    private static void Write(Stream file, Sheet sheet, SheetKind kind, float ground)
    {
        var low = float.MaxValue;
        for (var index = 0; index < sheet.Height.Length; index++)
        {
            if (sheet.Footing[index] != Footing.Nothing)
            {
                low = Math.Min(low, sheet.Height[index]);
            }
        }

        for (var index = 0; index < (sheet.Cover?.Length ?? 0); index++)
        {
            if (sheet.Cover![index] != Footing.Nothing)
            {
                low = Math.Min(low, sheet.CoverHeight![index]);
            }
        }

        low = low == float.MaxValue ? 0 : low;

        Span<byte> header = stackalloc byte[24];
        header[0] = (byte)kind;
        header[1] = (byte)(sheet.Cover is null ? 0 : 1);
        BinaryPrimitives.WriteUInt16LittleEndian(header[2..], 0);
        BinaryPrimitives.WriteUInt16LittleEndian(header[4..], (ushort)sheet.Width);
        BinaryPrimitives.WriteUInt16LittleEndian(header[6..], (ushort)sheet.Rows);
        BinaryPrimitives.WriteInt32LittleEndian(header[8..], sheet.Area.Left);
        BinaryPrimitives.WriteInt32LittleEndian(header[12..], sheet.Area.Top);
        BinaryPrimitives.WriteSingleLittleEndian(header[16..], ground);
        BinaryPrimitives.WriteSingleLittleEndian(header[20..], low);
        file.Write(header);

        var kinds = new byte[sheet.Footing.Length];
        for (var index = 0; index < kinds.Length; index++)
        {
            kinds[index] = (byte)((int)sheet.Footing[index] | (sheet.IsTerrain[index] ? 32 : 0) | (sheet.IsWall[index] ? 64 : 0) | (sheet.IsBelow[index] ? 128 : 0));
        }

        file.Write(kinds);
        WriteHeights(file, sheet.Height, sheet.Footing, sheet.Width, low);
        if (sheet.Cover is not null)
        {
            file.Write(Array.ConvertAll(sheet.Cover, footing => (byte)footing));
            WriteHeights(file, sheet.CoverHeight!, sheet.Cover, sheet.CoverWidth, low);
        }
    }

    /// <summary>First the low bytes of all, then the high ones. Where there is nothing the height above goes on.</summary>
    private static void WriteHeights(Stream file, float[] heights, Footing[] footing, int width, float low)
    {
        var lows = new byte[heights.Length];
        var highs = new byte[heights.Length];
        var above = new ushort[width];
        for (var index = 0; index < heights.Length; index++)
        {
            ref var last = ref above[index % width];
            var value = footing[index] == Footing.Nothing ? last : (ushort)Math.Clamp(MathF.Round((heights[index] - low) * PerMetre), 0, ushort.MaxValue);
            var change = (ushort)(value - last);
            last = value;
            lows[index] = (byte)change;
            highs[index] = (byte)(change >> 8);
        }

        file.Write(lows);
        file.Write(highs);
    }
}
