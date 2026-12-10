using Microsoft.Data.Sqlite;
using System.Text.Json;

namespace TextilePricingApp.Services;

public sealed record AssignmentChoice(int Id, string Name, string Code = "");
public sealed record AssignmentCounts(IReadOnlyDictionary<int, int> Products, IReadOnlyDictionary<int, int> Customers);
public sealed record AssignmentSearchRow(int Id, string Name, string Code, int Count);
public sealed record AssignmentSearchPage(IReadOnlyList<AssignmentSearchRow> Rows, int Total, bool HasMore);

public sealed class CustomerProductAssignmentRepository
{
    private readonly string _path;
    private readonly CustomerRepository _customers;
    private readonly AnalysisRepository _products;
    private readonly object _gate = new();
    private bool _initialized;

    public CustomerProductAssignmentRepository(IWebHostEnvironment environment, CustomerRepository customers, AnalysisRepository products)
    {
        _path = Path.Combine(environment.ContentRootPath, "App_Data", "pricing.db");
        _customers = customers;
        _products = products;
    }

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection($"Data Source={_path};Foreign Keys=True");
        connection.Open();
        return connection;
    }

    private void Initialize()
    {
        lock (_gate)
        {
            if (_initialized) return;
            // Initialize the existing parent tables before adding relationships.
            _customers.GetAll();
            _products.GetAll(take: 1);
            using var connection = Open();
            using var command = connection.CreateCommand();
            command.CommandText = """
                CREATE TABLE IF NOT EXISTS CustomerProductAssignments (
                    CustomerId INTEGER NOT NULL REFERENCES Customers(Id) ON DELETE CASCADE,
                    ProductId INTEGER NOT NULL REFERENCES ProductRecipes(Id) ON DELETE CASCADE,
                    PRIMARY KEY (CustomerId, ProductId)
                );
                CREATE INDEX IF NOT EXISTS IX_CustomerProductAssignments_ProductId
                    ON CustomerProductAssignments(ProductId);
                CREATE TRIGGER IF NOT EXISTS CustomerProductAssignments_DeleteCustomer
                    AFTER DELETE ON Customers BEGIN
                    DELETE FROM CustomerProductAssignments WHERE CustomerId = OLD.Id;
                END;
                CREATE TRIGGER IF NOT EXISTS CustomerProductAssignments_DeleteProduct
                    AFTER DELETE ON ProductRecipes BEGIN
                    DELETE FROM CustomerProductAssignments WHERE ProductId = OLD.Id;
                END;
                """;
            command.ExecuteNonQuery();
            // Merge the legacy customer-page relationships once, without changing discounts.
            // A version marker prevents removed assignments from returning on next startup.
            using var transaction = connection.BeginTransaction();
            command.Transaction = transaction;
            command.CommandText = """
                CREATE TABLE IF NOT EXISTS CustomerAssignmentMigrations (Version INTEGER PRIMARY KEY);
                INSERT OR IGNORE INTO CustomerProductAssignments(CustomerId, ProductId)
                SELECT d.CustomerId, p.Id FROM CustomerProductDiscounts d
                JOIN Customers c ON c.Id=d.CustomerId
                JOIN ProductRecipes p ON p.Code=d.ProductCode COLLATE NOCASE
                WHERE NOT EXISTS (SELECT 1 FROM CustomerAssignmentMigrations WHERE Version=1);
                INSERT OR IGNORE INTO CustomerAssignmentMigrations(Version) VALUES(1);
                """;
            command.ExecuteNonQuery();
            transaction.Commit();
            _initialized = true;
        }
    }

    public void EnsureInitialized() => Initialize();

    public IReadOnlyList<AssignmentChoice> Products()
    {
        Initialize();
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT Id, Name, Code FROM ProductRecipes ORDER BY Code, Name";
        using var reader = command.ExecuteReader();
        var result = new List<AssignmentChoice>();
        while (reader.Read()) result.Add(new(reader.GetInt32(0), reader.GetString(1), reader.GetString(2)));
        return result;
    }

    public IReadOnlyList<AssignmentChoice> Customers()
    {
        Initialize();
        return _customers.GetAll().Select(item => new AssignmentChoice(item.Id, item.Name)).ToList();
    }

    public AssignmentSearchPage Search(string side, string? query, int page)
    {
        Initialize();
        const int size = 40;
        var (owner, _, table) = Columns(side);
        var code = side == "product" ? "item.Code" : "''";
        var order = side == "product" ? "item.Code, item.Name, item.Id" : "item.Name, item.Id";
        var text = (query ?? "").Trim();
        text = CatalogGrid.NormalizeFabricText(text[..Math.Min(text.Length, 160)]);
        var filter = text.Length == 0 ? "" : $"WHERE instr(assignment_text(item.Name || ' ' || {code}), $text) > 0";
        using var connection = Open();
        connection.CreateFunction<string, string>("assignment_text", CatalogGrid.NormalizeFabricText, isDeterministic: true);
        using var transaction = connection.BeginTransaction(deferred: true);
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        if (text.Length > 0) command.Parameters.AddWithValue("$text", text);
        command.CommandText = $"SELECT count(*) FROM {table} item {filter}";
        var total = Convert.ToInt32(command.ExecuteScalar());
        var offset = ((long)Math.Max(1, page) - 1) * size;
        if (offset >= total) return new([], total, false);
        command.CommandText = $"""
            SELECT item.Id, item.Name, {code},
                (SELECT count(*) FROM CustomerProductAssignments WHERE {owner} = item.Id)
            FROM {table} item {filter}
            ORDER BY {order} LIMIT {size} OFFSET $offset
            """;
        command.Parameters.AddWithValue("$offset", offset);
        using var reader = command.ExecuteReader();
        var rows = new List<AssignmentSearchRow>(size);
        while (reader.Read())
            rows.Add(new(reader.GetInt32(0), reader.GetString(1), reader.GetString(2), reader.GetInt32(3)));
        return new(rows, total, offset + rows.Count < total);
    }

    public IReadOnlyList<AssignmentChoice> RelatedChoices(string side, int id)
    {
        Initialize();
        var (owner, related, _) = Columns(side);
        var product = side == "customer";
        var table = product ? "ProductRecipes" : "Customers";
        var code = product ? "item.Code" : "''";
        var order = product ? "item.Code, item.Name, item.Id" : "item.Name, item.Id";
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = $"""
            SELECT item.Id, item.Name, {code}
            FROM CustomerProductAssignments a JOIN {table} item ON item.Id = a.{related}
            WHERE a.{owner} = $id ORDER BY {order}
            """;
        command.Parameters.AddWithValue("$id", id);
        using var reader = command.ExecuteReader();
        var rows = new List<AssignmentChoice>();
        while (reader.Read()) rows.Add(new(reader.GetInt32(0), reader.GetString(1), reader.GetString(2)));
        return rows;
    }

    public IReadOnlyList<int> RelatedIds(string side, int id)
    {
        Initialize();
        var (owner, related, _) = Columns(side);
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = $"SELECT {related} FROM CustomerProductAssignments WHERE {owner} = $id";
        command.Parameters.AddWithValue("$id", id);
        using var reader = command.ExecuteReader();
        var result = new List<int>();
        while (reader.Read()) result.Add(reader.GetInt32(0));
        return result;
    }

    public AssignmentCounts Counts()
    {
        Initialize();
        using var connection = Open();
        using var transaction = connection.BeginTransaction();
        Dictionary<int, int> ReadCounts(string column)
        {
            using var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandText = $"SELECT {column}, COUNT(*) FROM CustomerProductAssignments GROUP BY {column}";
            using var reader = command.ExecuteReader();
            var counts = new Dictionary<int, int>();
            while (reader.Read()) counts.Add(reader.GetInt32(0), reader.GetInt32(1));
            return counts;
        }
        var result = new AssignmentCounts(ReadCounts("ProductId"), ReadCounts("CustomerId"));
        transaction.Commit();
        return result;
    }

    public bool Save(string side, int id, IEnumerable<int> relatedIds)
    {
        Initialize();
        var (owner, related, ownerTable) = Columns(side);
        var relatedTable = side == "product" ? "Customers" : "ProductRecipes";
        var ids = JsonSerializer.Serialize(relatedIds.Distinct());
        using var connection = Open();
        using var transaction = connection.BeginTransaction();
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.Parameters.AddWithValue("$id", id);
        command.Parameters.AddWithValue("$ids", ids);
        command.CommandText = $"""
            SELECT EXISTS(SELECT 1 FROM {ownerTable} WHERE Id = $id)
                AND NOT EXISTS(SELECT 1 FROM json_each($ids) requested
                    LEFT JOIN {relatedTable} item ON item.Id = requested.value WHERE item.Id IS NULL)
            """;
        if (Convert.ToInt32(command.ExecuteScalar()) != 1) return false;
        command.CommandText = $"""
            DELETE FROM CustomerProductAssignments WHERE {owner} = $id
                AND {related} NOT IN (SELECT value FROM json_each($ids));
            INSERT INTO CustomerProductAssignments ({owner}, {related})
                SELECT $id, value FROM json_each($ids) requested
                WHERE NOT EXISTS(SELECT 1 FROM CustomerProductAssignments
                    WHERE {owner} = $id AND {related} = requested.value);
            """;
        command.ExecuteNonQuery();
        transaction.Commit();
        return true;
    }

    private static (string Owner, string Related, string Table) Columns(string side) => side switch
    {
        "product" => ("ProductId", "CustomerId", "ProductRecipes"),
        "customer" => ("CustomerId", "ProductId", "Customers"),
        _ => throw new ArgumentException("Invalid assignment side", nameof(side))
    };
}
