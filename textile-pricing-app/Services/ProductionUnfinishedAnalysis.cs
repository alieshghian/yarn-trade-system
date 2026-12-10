using System.Text.Json;
using Microsoft.Data.Sqlite;
using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public sealed record ProductionUnfinishedPhoto(byte[] Content, string ContentType);
public sealed record ProductionUnfinishedAnalysis(string Token, ProductionAnalysisInput Input, int? ReturnDraft,
    Dictionary<string, string[]> Fields, List<ProductionUnfinishedPhoto> Photos);

public sealed partial class ProductionAnalysisRepository
{
    private const string UnfinishedConflict = "ابتدا آنالیز نیمه‌تمام را ادامه دهید و ذخیره کنید.";

    public ProductionUnfinishedAnalysis? Unfinished(int user)
    {
        using var db = Open();
        using var query = Command(db, null, "SELECT Payload FROM ProductionUnfinishedAnalysis WHERE UserId=$user", ("$user", user));
        return query.ExecuteScalar() is string json ? JsonSerializer.Deserialize<ProductionUnfinishedAnalysis>(json) : null;
    }

    public void KeepUnfinished(int user, string? previousToken, ProductionUnfinishedAnalysis checkpoint)
    {
        using var db = Open();
        using var transaction = db.BeginTransaction(deferred: false);
        RequireUnfinishedToken(db, transaction, user, previousToken, checkpoint.Input);
        using var write = Command(db, transaction, """
            INSERT INTO ProductionUnfinishedAnalysis (UserId,Token,Payload) VALUES ($user,$token,$payload)
            ON CONFLICT(UserId) DO UPDATE SET Token=excluded.Token, Payload=excluded.Payload
            """, ("$user", user), ("$token", checkpoint.Token), ("$payload", JsonSerializer.Serialize(checkpoint)));
        write.ExecuteNonQuery();
        transaction.Commit();
    }

    private static void RequireUnfinishedToken(SqliteConnection db, SqliteTransaction transaction, int user,
        string? supplied, ProductionAnalysisInput input)
    {
        using var read = Command(db, transaction, """
            SELECT Token, json_extract(Payload,'$.Input.DraftProductId'), json_extract(Payload,'$.Input.BaseVersion')
            FROM ProductionUnfinishedAnalysis WHERE UserId=$user
            """, ("$user", user));
        using var row = read.ExecuteReader();
        if (!row.Read())
        {
            if (supplied is not null) throw new InvalidOperationException(UnfinishedConflict);
            return;
        }

        int? draft = row.IsDBNull(1) ? null : row.GetInt32(1);
        if (row.GetString(0) != supplied || draft != input.DraftProductId ||
            (draft.HasValue && row.GetInt32(2) != input.BaseVersion))
            throw new InvalidOperationException(UnfinishedConflict);
    }
}
