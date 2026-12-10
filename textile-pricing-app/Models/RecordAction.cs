namespace TextilePricingApp.Models;

public sealed record RecordAction(string Key, string Label, string Command, bool Submit = false, bool Disabled = false,
    bool EntryOnly = false, bool Danger = false, bool Always = false, string? TargetForm = null, string? Url = null);
