using System.Linq.Expressions;
using YarnTrade.Api.Data;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Query;
namespace YarnTrade.Api.Controllers;

// Shared bounded SQL query engine used by warehouse, zones and approved yarn reports.
internal static class ServerReportQuery {
    internal static ActionResult<ServerGridPage<T>> WithOutputPolicy<T>(ActionResult<ServerGridPage<T>> result, string? policy)
    {
        if (policy is not null && result.Result is OkObjectResult { Value: ServerGridPage<T> page } ok)
            ok.Value = page with { OutputPolicy = policy };
        return result;
    }

    public static async Task<ActionResult<ServerGridPage<T>>> Run<T>(IQueryable<T> query,WarehouseGridRequest request, CancellationToken ct, string[] searchable, string? recencyColumn=null, string? defaultSortColumn=null, bool sqlServerIdentifiers=false,
        Func<IQueryable<T>, CancellationToken, Task<IReadOnlyDictionary<string, decimal>>>? summarize = null,
        IQueryable<T>? totalScope = null,
        Func<IQueryable<T>, Expression<Func<T, bool>>, CancellationToken, Task<(IReadOnlyDictionary<string, decimal> Totals, IReadOnlyDictionary<string, decimal> Filtered, int Count)>>? summarizeAndCount = null,
        bool omitDecimalCellsForExactIdentifiers = false, bool skipUnneededSqlNormalization = false, bool exactSearchByKey = false,
        Func<IQueryable<T>, CancellationToken, Task<T[]>>? readPage = null,
        Expression<Func<T, Guid>>? financialRowId = null) where T : class {
        // The same endpoint reauthorizes the caller before the shared grid publishes any output.
        const string financialPolicy = "finance:rows";
        if (financialRowId != null && request.OutputIds is { } ids)
        {
            if (request.OutputPolicy != financialPolicy || ids.Length == 0 ||
                await query.Select(financialRowId).CountAsync(id => ids.Contains(id), ct) != ids.Length)
                return new ForbidResult();
            return new NoContentResult();
        }
        string? Resolve(string id)=>searchable.FirstOrDefault(x=>string.Equals(x,id,StringComparison.OrdinalIgnoreCase));
        var page = Math.Clamp(request.Page, 1, 1000000); var size = Math.Clamp(request.PageSize, 1, 500);
        var unfiltered = totalScope ?? query;
        var searchRow = Expression.Parameter(typeof(T), "row");
        var search = SearchPredicate<T>(request.Search, request.SearchMode, request.ReverseSearch, searchRow,
            searchable.Select(column => CellText(Expression.Property(searchRow, column))).ToArray(),
            sqlServerIdentifiers:sqlServerIdentifiers, omitDecimalCellsForExactIdentifiers:omitDecimalCellsForExactIdentifiers,
            skipUnneededSqlNormalization:skipUnneededSqlNormalization);
        if (search is not null) query = query.Where(search);
        Expression summaryFilter = search?.Body ?? Expression.Constant(true);
        var searched=query;
        foreach (var (id, filter) in request.Filters ?? []) {
            var column = Resolve(id); if (column is null || id == request.OptionsColumn) continue;
            var selector = Selector<T>(column); var text = selector.Body;
            var raw=Expression.Property(selector.Parameters[0],column);
            var numeric=raw.Type==typeof(decimal)||raw.Type==typeof(decimal?);
            Expression body = Expression.Constant(true);
            if(filter.ValueRule is {} rule){
                if(!numeric||rule.Kind is not ("top" or "bottom" or "aboveAverage" or "belowAverage"))return new BadRequestObjectResult(new{error="قانون فیلتر عددی معتبر نیست."});
                var numbers=searched.Select(Expression.Lambda<Func<T,decimal?>>(Expression.Convert(raw,typeof(decimal?)),selector.Parameters)).Where(n=>n!=null);
                decimal? threshold=rule.Kind switch{
                    "aboveAverage" or "belowAverage"=>await numbers.AverageAsync(ct),
                    "top"=>await numbers.OrderByDescending(n=>n).Take(Math.Clamp(rule.Count,1,1000000)).MinAsync(ct),
                    _=>await numbers.OrderBy(n=>n).Take(Math.Clamp(rule.Count,1,1000000)).MaxAsync(ct)
                };
                body=threshold is null?Expression.Constant(false):NumericCondition(raw,new(rule.Kind switch{"aboveAverage"=>"greaterThan","belowAverage"=>"lessThan","top"=>"greaterOrEqual",_=>"lessOrEqual"},threshold.Value.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            }
            if (filter.SelectedValues is {} selected) {
                var values = selected.Select(key => key == "\0blank" ? "" : key.StartsWith("string:") ? key[7..] : key.StartsWith("number:")?key[7..]:key).ToArray();
                if(numeric){
                    if(values.Any(v=>v!=""&&!decimal.TryParse(v,System.Globalization.NumberStyles.Number,System.Globalization.CultureInfo.InvariantCulture,out _)))return new BadRequestObjectResult(new{error="مقدار فیلتر عددی معتبر نیست."});
                    var numbers=values.Select(v=>v==""?(decimal?)null:decimal.Parse(v,System.Globalization.CultureInfo.InvariantCulture)).ToArray();
                    Expression selection=Expression.Call(typeof(Enumerable),nameof(Enumerable.Contains),[typeof(decimal?)],Expression.Constant(numbers),Expression.Convert(raw,typeof(decimal?)));
                    body=Expression.AndAlso(body,filter.SelectionMode=="exclude"?Expression.Not(selection):selection);
                }else {Expression selection=Expression.Call(typeof(Enumerable), nameof(Enumerable.Contains), [typeof(string)], Expression.Constant(values), text);body=Expression.AndAlso(body,filter.SelectionMode=="exclude"?Expression.Not(selection):selection);}
            }
            if (filter.Custom is {} custom) {
                if (!ValidOperator(custom.First.Operator,numeric) || custom.Second is {} other && !ValidOperator(other.Operator,numeric)) return new BadRequestObjectResult(new {error="عملگر فیلتر معتبر نیست."});
                if(numeric&&new[]{custom.First,custom.Second}.Where(c=>c is not null).Any(c=>!decimal.TryParse(c!.Value,System.Globalization.NumberStyles.Number,System.Globalization.CultureInfo.InvariantCulture,out _)||c.Operator=="between"&&!decimal.TryParse(c.SecondValue,System.Globalization.NumberStyles.Number,System.Globalization.CultureInfo.InvariantCulture,out _)))return new BadRequestObjectResult(new{error="مقدار فیلتر عددی معتبر نیست."});
                var condition = numeric?NumericCondition(raw,custom.First):Condition(text, custom.First);
                if (custom.Second is {} second){var next=numeric?NumericCondition(raw,second):Condition(text,second);condition = custom.Logic == "or" ? Expression.OrElse(condition,next) : Expression.AndAlso(condition,next);}
                body = Expression.AndAlso(body, condition);
            }
            query = query.Where(Expression.Lambda<Func<T, bool>>(body, selector.Parameters));
            if (summarizeAndCount is not null)
                summaryFilter = Expression.AndAlso(summaryFilter,
                    ReplacingExpressionVisitor.Replace(selector.Parameters[0], searchRow, body));
        }
        if (request.OptionsColumn is {} option) {
            var column = Resolve(option); if (column is null) return new BadRequestObjectResult(new {error="ستون گزارش معتبر نیست."});
            var optionRow = Expression.Parameter(typeof(T), "row");
            query = ApplySearch(query, request.OptionsSearch, "contains", false, optionRow, [CellText(Expression.Property(optionRow, column))],
                skipUnneededSqlNormalization:skipUnneededSqlNormalization);
            var values = query.Select(SortSelector<T>(column)).Distinct();
            return new OkObjectResult(new ServerGridPage<T>([], 0, page, size, await values.OrderBy(x=>x).Take(500).ToArrayAsync(ct)));
        }
        var hasFilter = totalScope is not null || !string.IsNullOrWhiteSpace(request.Search) || request.Filters?.Count > 0;
        var totals = summarize is not null && page == 1 ? await summarize(unfiltered, ct) : null;
        var filteredTotals = totals != null && summarize is not null && hasFilter
            ? await summarize(query, ct) : totals;
        int? summarizedCount = null;
        if (summarizeAndCount is not null && page == 1)
        {
            var summary = await summarizeAndCount(unfiltered,
                Expression.Lambda<Func<T, bool>>(summaryFilter, searchRow), ct);
            totals = summary.Totals;
            filteredTotals = summary.Filtered;
            summarizedCount = summary.Count;
        }
        if (summarizedCount is null && request.SearchMode == "exact" && !request.ReverseSearch &&
            !string.IsNullOrWhiteSpace(request.Search))
        {
            if (exactSearchByKey)
            {
                // A TOP probe makes SQL Server favor repeated seeks in this wide joined report.
                var idSelector = IdSelector<T>();
                var nullableId = Expression.Lambda<Func<T, Guid?>>(
                    Expression.Convert(idSelector.Body, typeof(Guid?)), idSelector.Parameters);
                var keys = await query.Select(nullableId).GroupBy(_ => 1)
                    .Select(g => new { Count = g.Count(), Id = g.Min() }).ToArrayAsync(ct);
                summarizedCount = keys.SingleOrDefault()?.Count ?? 0;
                if (summarizedCount == 1 && page == 1 && keys[0].Id is Guid id)
                {
                    var byId = Expression.Lambda<Func<T, bool>>(
                        Expression.Equal(idSelector.Body, Expression.Constant(id)), idSelector.Parameters);
                    var row = await query.Where(byId).ToArrayAsync(ct);
                    if (row.Length == 1)
                        return new OkObjectResult(new ServerGridPage<T>(row, 1, page, size,
                            Totals: totals, FilteredTotals: filteredTotals, OutputPolicy: financialRowId == null ? null : financialPolicy));
                    summarizedCount = null;
                }
            }
            else
            {
                // Cheap exact lookups need neither a sorted scan nor another count.
                var matches = await query.Take(2).ToArrayAsync(ct);
                if (matches.Length < 2)
                    return new OkObjectResult(new ServerGridPage<T>(page == 1 ? matches : [], matches.Length,
                        page, size, Totals: totals, FilteredTotals: filteredTotals, OutputPolicy: financialRowId == null ? null : financialPolicy));
            }
        }
        var total = summarizedCount ?? await query.CountAsync(ct);
        if (total <= (page - 1) * size)
            return new OkObjectResult(new ServerGridPage<T>([], total, page, size, Totals:totals, FilteredTotals:filteredTotals));
        IOrderedQueryable<T>? sorted = null;
        foreach (var sort in request.Sort ?? []) {
            var column = Resolve(sort.Id); if (column is null) continue;
            var selector = SortSelector<T>(column);
            sorted = sorted is null ? sort.Direction == "desc" ? query.OrderByDescending(selector) : query.OrderBy(selector)
                : sort.Direction == "desc" ? sorted.ThenByDescending(selector) : sorted.ThenBy(selector);
        }
        sorted = (sorted ?? (recencyColumn is not null ? query.OrderByDescending(SortSelector<T>(recencyColumn)) : defaultSortColumn is not null ? query.OrderBy(SortSelector<T>(defaultSortColumn)) : query.OrderBy(Selector<T>(searchable[0])))).ThenBy(IdSelector<T>());
        var pageQuery = sorted.Skip((page-1)*size).Take(size);
        var items = readPage is null ? await pageQuery.ToArrayAsync(ct) : await readPage(pageQuery, ct);
        return new OkObjectResult(new ServerGridPage<T>(items, total, page, size,
            Totals:totals, FilteredTotals:filteredTotals, OutputPolicy: financialRowId == null ? null : financialPolicy));
    }
    internal static IQueryable<T> ApplySearch<T>(IQueryable<T> source, string? search, string? mode, bool reverse,
        ParameterExpression row, IReadOnlyList<Expression> searchable, bool cellsAlreadyNormalized = false,bool sqlServerIdentifiers=false,
        bool omitDecimalCellsForExactIdentifiers=false, bool skipUnneededSqlNormalization=false)
    {
        var predicate = SearchPredicate<T>(search, mode, reverse, row, searchable, cellsAlreadyNormalized,
            sqlServerIdentifiers, omitDecimalCellsForExactIdentifiers, skipUnneededSqlNormalization);
        return predicate is null ? source : source.Where(predicate);
    }

    private static Expression<Func<T, bool>>? SearchPredicate<T>(string? search, string? mode, bool reverse,
        ParameterExpression row, IReadOnlyList<Expression> searchable, bool cellsAlreadyNormalized = false,
        bool sqlServerIdentifiers = false, bool omitDecimalCellsForExactIdentifiers = false, bool skipUnneededSqlNormalization = false)
    {
        if (string.IsNullOrWhiteSpace(search)) return null;
        const string from = AppDbContext.LookupSourceCharacters;
        const string to = AppDbContext.LookupTargetCharacters;
        var text = AppDbContext.TranslateLookupCharacters(search.Trim(), from, to);
        var cells = cellsAlreadyNormalized ? searchable : searchable.Select(cell => NormalizeCell(cell, skipUnneededSqlNormalization)).ToArray();
        Expression match = Expression.Constant(true);
        foreach (var term in mode == "exact" ? [text] : text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
        {
            Expression any = Expression.Constant(false);
            var exactIdentifier = mode == "exact" && term.Length is >=3 and <=80 &&
                char.IsAsciiLetter(term[0]) && term.All(c => char.IsAsciiLetterOrDigit(c) || c == '-');
            var identifierPattern=sqlServerIdentifiers && !cellsAlreadyNormalized && exactIdentifier
                ? string.Concat(term.Select(c=>char.IsAsciiDigit(c)?$"[{c}{(char)('۰'+c-'0')}{(char)('٠'+c-'0')}]":c.ToString()))+"%"
                : null;
            for(var index=0;index<cells.Count;index++)
            {
                // SQL's fixed-point decimal text cannot equal an identifier with a Latin letter.
                if (omitDecimalCellsForExactIdentifiers && exactIdentifier &&
                    searchable[index] is MethodCallExpression { Object.Type: var valueType } &&
                    (valueType == typeof(decimal) || valueType == typeof(decimal?))) continue;
                var cell=cells[index];
                var value = Expression.Constant(term);
                Expression condition = mode switch
                {
                    "exact" => Expression.Equal(cell, value),
                    "contains" => Expression.Call(cell, nameof(string.Contains), Type.EmptyTypes, value),
                    _ => Expression.OrElse(Expression.Call(cell, nameof(string.StartsWith), Type.EmptyTypes, value),
                        Expression.Call(cell, nameof(string.Contains), Type.EmptyTypes, Expression.Constant(" " + term)))
                };
                // Identifiers commonly start with a Latin letter. Narrow candidates with a
                // SQL prefix before asking SQL Server to normalize the entire value. Keep
                // the final exact comparison, including its collation and padding rules.
                if(identifierPattern!=null)
                {
                    var prefix=Expression.Call(typeof(DbFunctionsExtensions),nameof(DbFunctionsExtensions.Like),Type.EmptyTypes,
                        Expression.Property(null,typeof(EF),nameof(EF.Functions)),searchable[index],Expression.Constant(identifierPattern));
                    condition=Expression.AndAlso(prefix,condition);
                }
                any = Expression.OrElse(any, condition);
            }
            match = Expression.AndAlso(match, any);
        }
        return Expression.Lambda<Func<T, bool>>(reverse ? Expression.Not(match) : match, row);
    }

    private static Expression NormalizeCell(Expression cell, bool skipUnneededSqlNormalization)
    {
        const string from = AppDbContext.LookupSourceCharacters;
        const string to = AppDbContext.LookupTargetCharacters;
        var normalized = Expression.Call(typeof(AppDbContext), nameof(AppDbContext.TranslateLookupCharacters),
            Type.EmptyTypes, cell, Expression.Constant(from), Expression.Constant(to));
        if (!skipUnneededSqlNormalization) return normalized;

        // Test the literal source characters using a binary collation. The comparison afterward
        // still uses the original column collation, including its case and padding rules.
        var functions = Expression.Property(null, typeof(EF), nameof(EF.Functions));
        var binary = Expression.Call(typeof(RelationalDbFunctionsExtensions), nameof(RelationalDbFunctionsExtensions.Collate),
            [typeof(string)], functions, cell, Expression.Constant("Latin1_General_100_BIN2"));
        var hasSourceCharacters = Expression.Call(typeof(DbFunctionsExtensions), nameof(DbFunctionsExtensions.Like),
            Type.EmptyTypes, functions, binary, Expression.Constant("%[" + from + "]%"));
        return Expression.Condition(hasSourceCharacters, normalized, cell);
    }

    private static Expression<Func<T,string>> Selector<T>(string column) {
        var p=Expression.Parameter(typeof(T),"row"); return Expression.Lambda<Func<T,string>>(CellText(Expression.Property(p,column)),p);
    }
    private static Expression CellText(Expression value)=>value.Type==typeof(string)?Expression.Coalesce(value,Expression.Constant("")):Expression.Call(value,nameof(ToString),Type.EmptyTypes);
    private static Expression<Func<T,object>> SortSelector<T>(string column){var p=Expression.Parameter(typeof(T),"row");return Expression.Lambda<Func<T,object>>(Expression.Convert(Expression.Property(p,column),typeof(object)),p);}
    private static Expression<Func<T,Guid>> IdSelector<T>() { var p=Expression.Parameter(typeof(T),"row");return Expression.Lambda<Func<T,Guid>>(Expression.Property(p,"Id"),p); }
    private static bool ValidOperator(string op,bool numeric) => numeric?op is "equals" or "notEquals" or "greaterThan" or "greaterOrEqual" or "lessThan" or "lessOrEqual" or "between":op is "equals" or "on" or "notEquals" or "contains" or "notContains" or "beginsWith" or "endsWith";
    private static Expression NumericCondition(Expression raw,GridConditionRequest c){
        if(c.Operator=="between"){
            var a=decimal.Parse(c.Value,System.Globalization.CultureInfo.InvariantCulture);var b=decimal.Parse(c.SecondValue!,System.Globalization.CultureInfo.InvariantCulture);
            return Expression.AndAlso(NumericCondition(raw,new("greaterOrEqual",Math.Min(a,b).ToString(System.Globalization.CultureInfo.InvariantCulture))),NumericCondition(raw,new("lessOrEqual",Math.Max(a,b).ToString(System.Globalization.CultureInfo.InvariantCulture))));
        }
        var left=Expression.Convert(raw,typeof(decimal?));var right=Expression.Convert(Expression.Constant(decimal.Parse(c.Value,System.Globalization.CultureInfo.InvariantCulture)),typeof(decimal?));
        return c.Operator switch {"equals"=>Expression.Equal(left,right),"notEquals"=>Expression.NotEqual(left,right),"greaterThan"=>Expression.GreaterThan(left,right),"greaterOrEqual"=>Expression.GreaterThanOrEqual(left,right),"lessThan"=>Expression.LessThan(left,right),"lessOrEqual"=>Expression.LessThanOrEqual(left,right),_=>throw new ArgumentException("Invalid numeric filter")};
    }
    private static Expression Condition(Expression text, GridConditionRequest c) {
        var value=Expression.Constant(c.Value.Trim());
        Expression result=c.Operator switch {
            "equals" or "on" => Expression.Equal(text,value), "notEquals" => Expression.NotEqual(text,value),
            "contains" or "notContains" => Expression.Call(text,nameof(string.Contains),Type.EmptyTypes,value),
            "beginsWith" => Expression.Call(text,nameof(string.StartsWith),Type.EmptyTypes,value),
            "endsWith" => Expression.Call(text,nameof(string.EndsWith),Type.EmptyTypes,value),
            _ => throw new ArgumentException("Unsupported report filter")
        };
        return c.Operator=="notContains" ? Expression.Not(result) : result;
    }
}
