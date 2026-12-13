using Microsoft.AspNetCore.Identity;
using Microsoft.Data.SqlClient;
using YarnTrade.Api.Domain;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;

namespace YarnTrade.Api.Services;

internal static class PerformanceCatalog
{
    internal const string Name = "GlobalTrade_Performance";
    internal const int ApiPort = 5225;
    internal const int FrontendPort = 5175;
    internal const int AccountCount = 100;
    private const decimal FullContainerFixtureCbmPerTon = 3.2m;

    internal static string AccountEmail(int index) => $"load-{index:D3}@globaltrade.example.test";

    internal static async Task PrepareAccountsAsync(UserManager<AppUser> users, AppDbContext db)
    {
        for (var index = 1; index <= AccountCount; index++)
        {
            var email = AccountEmail(index);
            var user = await users.FindByEmailAsync(email);
            if (user is not null)
            {
                if (!user.IsActive || !await users.IsInRoleAsync(user, "ReportViewer") ||
                    !await db.UserPermissions.AnyAsync(p => p.UserId == user.Id && p.PermissionKey == "commerce.view" && p.IsGranted))
                    throw new InvalidOperationException("The enrolled Performance account no longer has its expected role and scope.");
                await EnsureLookupPermissionAsync(db, user.Id);
                continue;
            }

            user = new AppUser { UserName = email, Email = email, EmailConfirmed = true, DisplayName = $"Synthetic reader {index}", PreferredLanguage = "en", IsActive = true };
            var password = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(24)) + "Gt!5";
            if (!(await users.CreateAsync(user, password)).Succeeded || !(await users.AddToRoleAsync(user, "ReportViewer")).Succeeded)
                throw new InvalidOperationException("Could not provision a synthetic Performance reader.");
            db.UserPermissions.Add(new UserPermission { UserId = user.Id, PermissionKey = "commerce.view", IsGranted = true });
            db.UserPermissions.Add(new UserPermission { UserId = user.Id, PermissionKey = "yarns.view", IsGranted = true });
            await db.SaveChangesAsync();
        }
    }

    private static async Task EnsureLookupPermissionAsync(AppDbContext db, Guid id)
    {
        var existing = await db.UserPermissions.SingleOrDefaultAsync(p => p.UserId == id && p.PermissionKey == "yarns.view");
        if (existing is { IsGranted: false })
            throw new InvalidOperationException("The enrolled Performance lookup permission is explicitly denied.");
        if (existing is null)
        {
            db.UserPermissions.Add(new UserPermission { UserId = id, PermissionKey = "yarns.view", IsGranted = true });
            await db.SaveChangesAsync();
        }
    }

    internal static async Task PreparePurchaseExamplesAsync(AppDbContext db)
    {
        if (await db.BusinessContractVersions.AnyAsync(version => version.ContractName == "Synthetic Performance partnership"))
        {
            var existing = await db.YarnItems.SingleAsync(y => y.Code == "1010" && y.NameEn == "Synthetic fixture yarn");
            if (!await db.Set<YarnDefinitionState>().AnyAsync(state => state.YarnId == existing.Id))
                db.Add(PurchaseYarnDefinition(existing));
            var defaultPackaging = await db.Set<YarnPackagingCoefficient>()
                .SingleAsync(packaging => packaging.YarnId == existing.Id && packaging.IsDefault);
            if (defaultPackaging.CbmPerTon == 2)
                defaultPackaging.CbmPerTon = FullContainerFixtureCbmPerTon;
            await db.SaveChangesAsync();
            return;
        }

        var supplier = new Person { PersonCode = "PERF-XINSLI", DisplayName = "XINSLI Synthetic Supplier", PreferredLanguage = "en" };
        var first = new Investor { InvestorCode = "PERF-I1", LegalName = "Synthetic Investor One", PersonType = PersonType.Company };
        var second = new Investor { InvestorCode = "PERF-I2", LegalName = "Synthetic Investor Two", PersonType = PersonType.Company };
        var contract = new BusinessContractVersion
        {
            VersionNumber = 91001, ContractName = "Synthetic Performance partnership", EffectiveFrom = new(2000,1,1),
            PrimaryInvestorId = first.Id, PartnerInvestorId = second.Id, PartnerPersonId = supplier.Id,
            BusinessStructure = BusinessStructure.Partnership, BaseCurrency = Currency.USD, CashSalesAllowed = true,
            OwnershipParty1Percent = 50, OwnershipParty2Percent = 50,
            NormalSaleProfitParty1Percent = 50, NormalSaleProfitParty2Percent = 50,
            CreditSaleProfitParty1Percent = 50, CreditSaleProfitParty2Percent = 50,
            LossParty1Percent = 50, LossParty2Percent = 50, CostResponsibilitiesJson = "[]",
            PartnerEntitlementCreatedWhen = "OnTransactionPosting", CashSaleClaimPayableWhen = "OnCollection",
            CreditSaleClaimPayableWhen = "OnCollection"
        };
        var type = await db.YarnTypes.SingleAsync(y => y.Code == "CHENILLE");
        var yarn = new YarnItem { YarnTypeId=type.Id, Code="1010", NameFa="نخ آزمایشی", NameEn="Synthetic fixture yarn" };
        db.AddRange(supplier, new PersonRole { PersonId=supplier.Id, Role="ForeignSupplier" }, first, second, contract, yarn, PurchaseYarnDefinition(yarn),
            new YarnColor { YarnId=yarn.Id, Value="1400", NormalizedValue="1400", IsDefault=true });
        foreach (var name in new[] { "گونی", "کارتن" })
        {
            var packaging = await db.Set<YarnDefinitionReference>().SingleOrDefaultAsync(p => p.FieldId=="packaging" && p.NormalizedName==name);
            if (packaging is null)
            {
                packaging = new YarnDefinitionReference { FieldId="packaging", Name=name, NormalizedName=name };
                db.Add(packaging);
            }
            db.Add(new YarnPackagingCoefficient { YarnId=yarn.Id, PackagingId=packaging.Id, CbmPerTon=name=="گونی" ? FullContainerFixtureCbmPerTon : 2, IsDefault=name=="گونی" });
        }
        foreach (var index in new[] { 1, 2 })
        {
            var invoice = new PurchaseInvoice {
                InternalNumber=$"K910000{index}", InvoiceDate=new(2025,1,index), SupplierId=supplier.Id,
                BusinessContractVersionId=contract.Id, Currency=Currency.USD,
                GoodsTotal=60, GrandTotal=60, TotalNetWeight=30, TotalGrossWeight=31, TotalPackages=1,
                Items=[new PurchaseInvoiceItem { YarnItemId=yarn.Id, OriginalDescription=yarn.NameFa, LineNumber=1,
                    NetWeight=30, GrossWeight=31, PackageCount=1, UnitPriceUSD=2, GoodsAmountUSD=60 }]
            };
            db.Add(invoice);
        }
        await db.SaveChangesAsync();
    }

    private static YarnDefinitionState PurchaseYarnDefinition(YarnItem yarn)
    {
        using var resource = typeof(PerformanceCatalog).Assembly
            .GetManifestResourceStream("YarnTrade.Api.Contracts.YarnApprovedDefinition.json")
            ?? throw new InvalidOperationException("The approved yarn definition is missing.");
        using var definition = System.Text.Json.JsonDocument.Parse(resource);
        return new YarnDefinitionState
        {
            YarnId = yarn.Id,
            ReleaseId = definition.RootElement.GetProperty("releaseId").GetString()
                ?? throw new InvalidOperationException("The approved yarn definition has no release ID."),
            NormalizedName = yarn.NameFa
        };
    }

    internal static string Connection(Guid id, string? approvedConnection)
    {
        if (id == Guid.Empty || string.IsNullOrWhiteSpace(approvedConnection))
            throw new InvalidOperationException("The enrolled Performance database GUID and connection are required.");
        var settings = new SqlConnectionStringBuilder(approvedConnection);
        if (settings.DataSource != "." || settings.InitialCatalog != Name || !settings.IntegratedSecurity ||
            settings.AttachDBFilename.Length != 0 || settings.UserID.Length != 0 ||
            settings.FailoverPartner.Length != 0 || settings.ApplicationIntent != ApplicationIntent.ReadWrite)
            throw new InvalidOperationException("Performance requires the exact local, independent catalog and Windows authentication.");
        settings.MaxPoolSize = 120;
        settings.ConnectRetryCount = 0;
        return settings.ConnectionString;
    }

    internal static async Task<YarnPurchaseIsolation> VerifyAsync(string connectionString, Guid id, bool requireSchema)
    {
        await using var connection = new SqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')), DB_NAME(), r.database_guid
            FROM sys.database_recovery_status r
            WHERE r.database_id=DB_ID() AND DB_NAME() COLLATE Latin1_General_100_BIN2=N'GlobalTrade_Performance'
              AND r.database_guid=@id AND EXISTS (
                SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'GlobalTrade.ConcurrentTestFixture'
                    AND CONVERT(nvarchar(128),value)=N'Performance-v1')
              AND (@requireSchema=0 OR OBJECT_ID(N'dbo.YarnActiveDomesticReceiptLines',N'V') IS NOT NULL);
            """;
        command.Parameters.AddWithValue("@id", id);
        command.Parameters.AddWithValue("@requireSchema", requireSchema);
        await using var reader = await command.ExecuteReaderAsync();
        if (!await reader.ReadAsync()) throw new InvalidOperationException("Performance database identity, marker or schema did not verify.");
        return new YarnPurchaseIsolation(reader.GetString(0), reader.GetString(1), reader.GetGuid(2));
    }

    internal static async Task PrepareAsync(AppDbContext db, YarnPurchaseIsolation identity, string schemaPath)
    {
        // These are the same guarded versioned scripts used by the A4 browser test.
        // The outer transaction records each file atomically with its applied DDL.
        await db.Database.MigrateAsync();
        await db.Database.ExecuteSqlRawAsync("""
            IF OBJECT_ID(N'dbo.__GlobalTradePerformanceSchema',N'U') IS NULL
                CREATE TABLE dbo.__GlobalTradePerformanceSchema (Script nvarchar(300) PRIMARY KEY, Sha char(64) NOT NULL);
            """);
        var connection = db.Database.GetDbConnection();
        await connection.OpenAsync();
        var files = Directory.GetFiles(schemaPath, "*.up.sql").Order(StringComparer.Ordinal).ToArray();
        if (files.Length == 0) throw new InvalidOperationException("The versioned logistics scripts are missing.");
        foreach (var file in files)
        {
            var name = Path.GetFileName(file);
            var raw = await File.ReadAllTextAsync(file);
            var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(raw.Replace("\r\n","\n"))));
            await using var transaction = await connection.BeginTransactionAsync();
            await using var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandTimeout = 120;
            command.CommandText = "SELECT Sha FROM dbo.__GlobalTradePerformanceSchema WITH (UPDLOCK,HOLDLOCK) WHERE Script=@script";
            ((SqlCommand)command).Parameters.AddWithValue("@script", name);
            if (await command.ExecuteScalarAsync() is string previous)
            {
                if (previous != hash) throw new InvalidOperationException($"Applied Performance migration changed: {name}");
            }
            else
            {
                command.CommandText = raw
                    .Replace("YarnTrade_Phase1_20261127_173e8f", identity.Database)
                    .Replace("YarnTrade_LocalPurchaseRestore_ac221c709d", identity.Database)
                    .Replace("B0640345-DAFC-4A46-9D63-9B9A2E168285", identity.DatabaseGuid.ToString())
                    .Replace("477634B1-6254-44CE-9656-0A9CE6D36C86", identity.DatabaseGuid.ToString())
                    .Replace("DESKTOP-GPMG5JH", identity.Server.Replace("'", "''"));
                await command.ExecuteNonQueryAsync();
                command.CommandText = "INSERT dbo.__GlobalTradePerformanceSchema(Script,Sha) VALUES (@script,@hash)";
                ((SqlCommand)command).Parameters.AddWithValue("@hash", hash);
                await command.ExecuteNonQueryAsync();
            }
            await transaction.CommitAsync();
        }
    }
}
