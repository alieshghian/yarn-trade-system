namespace TextilePricingApp.Models;

public sealed record RecordAction(string Key, string Label, string Command, bool Submit = false, bool Disabled = false);
