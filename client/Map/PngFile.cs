using System.Buffers.Binary;
using System.IO.Compression;

namespace Tarkompanion.Client.Map;

/// <summary>A picture without transparency, as a PNG file. Written here so that it can be done away from the game's own thread.</summary>
internal static class PngFile
{
    private static readonly uint[] _sums = Enumerable
        .Range(0, 256)
        .Select(value => Enumerable.Range(0, 8).Aggregate((uint)value, (sum, _) => (sum & 1) == 1 ? 0xEDB88320 ^ (sum >> 1) : sum >> 1))
        .ToArray();

    /// <summary>Parts go one under the other. Each has three bytes a pixel and the same width.</summary>
    public static byte[] Write(int width, IReadOnlyList<byte[]> parts)
    {
        var stride = width * 3;
        using var packed = new MemoryStream();
        using (var packer = new ZLibStream(packed, CompressionLevel.Optimal, true))
        {
            var line = new byte[stride + 1];
            var last = new byte[stride];
            foreach (var part in parts)
            {
                for (var start = 0; start < part.Length; start += stride)
                {
                    // Each row as its difference from the one before, which packs well for flat areas
                    line[0] = 2;
                    for (var index = 0; index < stride; index++)
                    {
                        line[index + 1] = (byte)(part[start + index] - last[index]);
                    }

                    Array.Copy(part, start, last, 0, stride);
                    packer.Write(line);
                }
            }
        }

        var header = new byte[13];
        BinaryPrimitives.WriteInt32BigEndian(header, width);
        BinaryPrimitives.WriteInt32BigEndian(header.AsSpan(4), parts.Sum(part => part.Length / stride));
        header[8] = 8;
        header[9] = 2;

        using var file = new MemoryStream();
        file.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        WriteBlock(file, "IHDR"u8, header);
        WriteBlock(file, "IDAT"u8, packed.ToArray());
        WriteBlock(file, "IEND"u8, []);
        return file.ToArray();
    }

    private static void WriteBlock(Stream file, ReadOnlySpan<byte> name, byte[] content)
    {
        Span<byte> number = stackalloc byte[4];
        BinaryPrimitives.WriteInt32BigEndian(number, content.Length);
        file.Write(number);
        file.Write(name);
        file.Write(content);
        BinaryPrimitives.WriteUInt32BigEndian(number, ~Add(Add(uint.MaxValue, name), content));
        file.Write(number);
    }

    private static uint Add(uint sum, ReadOnlySpan<byte> bytes)
    {
        foreach (var value in bytes)
        {
            sum = _sums[(byte)(sum ^ value)] ^ (sum >> 8);
        }

        return sum;
    }
}
