using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using YarnTrade.Api.Data;
using YarnTrade.Api.Domain;
using YarnTrade.Api.Security;
using YarnTrade.Api.Services;

namespace YarnTrade.Api.Controllers;

public sealed partial class CustomerReceiptsController
{
    public sealed record ChequeAccountQuery(Guid CustomerId, string Bank, string? DrawerNationalCode);

    // Bank names are independent of receipt history. Source: https://cbi.ir/BanksInstitutions/BankInstitute.aspx
    internal static readonly string[] IranianChequeBanks =
    [
        "بانک اقتصادنوین", "بانک ایران زمین", "بانک پارسیان", "بانک پاسارگاد", "بانک تجارت",
        "بانک تجارتی ایران و اروپا", "بانک توسعه تعاون", "بانک توسعه صادرات ایران", "بانک خاورمیانه",
        "بانک دی", "بانک رفاه کارگران", "بانک سامان", "بانک سپه", "بانک سرمایه", "بانک سینا",
        "بانک شهر", "بانک صادرات ایران", "بانک صنعت و معدن", "بانک قرض‌الحسنه رسالت",
        "بانک قرض‌الحسنه مهر ایران", "بانک کارآفرین", "بانک کشاورزی", "بانک گردشگری",
        "بانک مرکزی ج.ا.ا", "بانک مشترک ایران - ونزوئلا", "بانک مسکن", "بانک ملت", "بانک ملی ایران", "پست بانک ایران",
        "مؤسسه اعتباری غیربانکی ملل"
    ];

    private static bool ExactNationalCode(string? code) => code is { Length: 10 } && code.All(char.IsAsciiDigit);

    [HttpGet("banks"), RequirePermission("finance.create")]
    public IActionResult Banks(string? q)
    {
        var term = q?.Trim() ?? "";
        if (term.Length > 250) return BadRequest();
        return Ok(IranianChequeBanks.Where(name => name.Contains(term, StringComparison.OrdinalIgnoreCase)));
    }

    [HttpGet("cheque-banks"), RequirePermission("finance.create"), RequirePermission("checks.create")]
    public async Task<IActionResult> ChequeBanks(string? q, CancellationToken ct)
    {
        var term = q?.Trim() ?? "";
        if (term.Length > 100) return BadRequest();
        var saved = await db.Checks.AsNoTracking().Where(row => row.BankName.Contains(term))
            .Select(row => row.BankName).Distinct().OrderBy(name => name).Take(40).ToListAsync(ct);
        return Ok(IranianChequeBanks.Where(name => name.Contains(term, StringComparison.OrdinalIgnoreCase))
            .Concat(saved.Where(name => name.Any(char.IsLetter))).Distinct(StringComparer.OrdinalIgnoreCase).Take(50));
    }

    [HttpPost("cheque-accounts"), RequirePermission("finance.create"), RequirePermission("checks.create")]
    public async Task<IActionResult> ChequeAccounts(ChequeAccountQuery input, CancellationToken ct)
    {
        var (customerId, rawBank, drawerNationalCode) = input;
        var bank = rawBank.Trim();
        var national = AppDbContext.CheckKey(drawerNationalCode);
        if (customerId == Guid.Empty || bank.Length is 0 or > 250 || national is not null && !ExactNationalCode(national))
            return BadRequest(new { error = "بانک، مشتری و کد ملی صاحب چک را بررسی کنید." });
        var bankNames = IranianBankBranches.EquivalentBankNames(bank);
        var source = from cheque in db.Checks.AsNoTracking()
            join line in db.MoneyDocumentLines.AsNoTracking() on (Guid?)cheque.Id equals line.CheckId
            join doc in db.MoneyDocuments.AsNoTracking() on line.MoneyDocumentId equals doc.Id
            where bankNames.Contains(cheque.BankName) && doc.Status == DocumentStatus.Posted && doc.DocumentType == MoneyDocumentType.Receipt &&
                (national == null ? cheque.CustomerId == customerId && line.PaymentMethod == PaymentMethod.Check
                  : cheque.DrawerNationalCode == national && line.PaymentMethod == PaymentMethod.ThirdPartyCheck)
                && cheque.AccountNumber != null && cheque.AccountNumber != ""
            select cheque;
        var recentAccounts = source.GroupBy(row => row.AccountNumber)
            .Select(group => new { AccountNumber = group.Key, LastSeen = group.Max(row => row.ReceivedDate) })
            .OrderByDescending(account => account.LastSeen).ThenBy(account => account.AccountNumber).Take(20);
        var recent = await (from account in recentAccounts
            from row in source.Where(row => row.AccountNumber == account.AccountNumber)
                .OrderByDescending(row => row.ReceivedDate).ThenByDescending(row => row.Id).Take(1)
            orderby account.LastSeen descending, account.AccountNumber
            select new {row.AccountNumber, row.BranchName, row.BranchCode, row.OwnerName}).ToListAsync(ct);
        return Ok(recent);
    }

    [HttpGet("cheque-branches"), RequirePermission("finance.create"), RequirePermission("checks.create")]
    public async Task<IActionResult> ChequeBranches(string bank, string? q, CancellationToken ct)
    {
        var term = AppDbContext.CheckKey(q);
        bank = bank.Trim();
        if (bank.Length is 0 or > 250 || term?.Length > 100) return BadRequest();
        var bankNames = IranianBankBranches.EquivalentBankNames(bank);
        var rows = await db.Checks.AsNoTracking().Where(row => bankNames.Contains(row.BankName) &&
            (row.BranchCode != null || row.BranchName != null) &&
            (term == null || row.BranchCode!.StartsWith(term) || row.BranchName!.Contains(term)))
            .Select(row => new { row.BranchCode, row.BranchName }).Distinct().OrderBy(row => row.BranchCode)
            .ThenBy(row => row.BranchName).Take(30).ToListAsync(ct);
        return Ok(rows.Select(row => new IranianBankBranches.BranchOption(row.BranchCode, row.BranchName))
            .Concat(IranianBankBranches.Find(bank, term)).Distinct()
            .OrderByDescending(row => term != null && row.BranchCode == term).Take(30).ToArray());
    }
}
