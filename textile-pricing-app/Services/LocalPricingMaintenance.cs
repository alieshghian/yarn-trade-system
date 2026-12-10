namespace TextilePricingApp.Services;

internal sealed class LocalPricingMaintenance(
    IWebHostEnvironment environment, IHostApplicationLifetime lifetime) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var leasePath = Path.Combine(environment.ContentRootPath, "App_Data", "pricing-update.lock");
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                using var lease = File.Open(leasePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            }
            catch (FileNotFoundException)
            {
            }
            catch (IOException error) when ((error.HResult & 0xFFFF) is 32 or 33)
            {
                lifetime.StopApplication();
                return;
            }
        }
    }
}
