using System.Diagnostics;
using System.Net.NetworkInformation;
using System.Text.Json;
using SPTarkov.Common.Models.Logging;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.DI;
using Path = System.IO.Path;

namespace Tarkompanion;

/// <summary>
///     Opens the web app together with the server: the one in the site folder, or the file named in site.txt next to the mod.
///     An empty site.txt keeps it closed.
///     The web app closes by itself when this process ends.
/// </summary>
[Injectable(InjectionType.Singleton, TypePriority = OnLoadOrder.PostLoad + 2)]
public class SiteStarter(ISptLogger<SiteStarter> logger) : IOnLoad
{
    private const int DefaultPort = 3210;

    public Task OnLoadAsync(CancellationToken cancellationToken)
    {
        // A site that does not open must never stop the game server
        try
        {
            Open();
        }
        catch (Exception exception)
        {
            logger.Error($"[Tarkompanion] the site could not be opened: {exception.Message}");
        }

        return Task.CompletedTask;
    }

    /// <summary>Written by the web app the first time it runs</summary>
    private static int ReadPort(string settings)
    {
        try
        {
            using var file = JsonDocument.Parse(File.ReadAllText(settings));
            return file.RootElement.GetProperty("port").GetInt32();
        }
        catch (Exception)
        {
            return DefaultPort;
        }
    }

    private void Open()
    {
        var folder = Path.GetDirectoryName(typeof(SiteStarter).Assembly.Location)!;
        var setting = Path.Combine(folder, "site.txt");
        var file = File.Exists(setting) ? File.ReadAllText(setting).Trim() : Path.Combine(folder, "site", "Tarkompanion.Site.exe");
        if (file.Length == 0)
        {
            return;
        }

        if (!File.Exists(file))
        {
            logger.Warning($"[Tarkompanion] the site was not opened, this file does not exist: {file}");
            return;
        }

        var port = int.TryParse(Environment.GetEnvironmentVariable("PORT"), out var chosen) ? chosen : ReadPort(Path.Combine(folder, "site", "settings.json"));
        if (IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners().Any(listener => listener.Port == port))
        {
            logger.Info($"[Tarkompanion] the site is already open on port {port}");
            return;
        }

        using var process = Process.Start(
            new ProcessStartInfo(file)
            {
                Arguments = $"--parent={Environment.ProcessId}",
                UseShellExecute = true,
                WindowStyle = ProcessWindowStyle.Minimized,
            }
        );
        logger.Success($"[Tarkompanion] opening the site: http://localhost:{port}");
    }
}
