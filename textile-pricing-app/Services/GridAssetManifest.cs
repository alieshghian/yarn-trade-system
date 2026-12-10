using System.Text.Json;

namespace TextilePricingApp.Services;

public sealed class GridAssetManifest(IWebHostEnvironment environment)
{
    private readonly object _gate = new();
    private string[]? _gridDependencies;

    public IReadOnlyList<string> GridDependencies()
    {
        lock (_gate)
        {
            if (_gridDependencies is not null) return _gridDependencies;
            var file = environment.WebRootFileProvider.GetFileInfo("laboratory-grid/module-manifest.json");
            if (!file.Exists) return [];
            using var stream = file.CreateReadStream();
            using var manifest = JsonDocument.Parse(stream);
            var modules = manifest.RootElement;
            var visited = new HashSet<string>(StringComparer.Ordinal);
            var dependencies = new List<string>();

            void AddImports(JsonElement module)
            {
                if (!module.TryGetProperty("imports", out var imports)) return;
                foreach (var import in imports.EnumerateArray())
                {
                    var id = import.GetString();
                    if (id is null || !visited.Add(id) || !modules.TryGetProperty(id, out var dependency)) continue;
                    if (dependency.GetProperty("file").GetString() is { } path) dependencies.Add(path);
                    AddImports(dependency);
                }
            }

            if (modules.TryGetProperty("pricing-grid.tsx", out var grid)) AddImports(grid);
            return _gridDependencies = dependencies.ToArray();
        }
    }
}
