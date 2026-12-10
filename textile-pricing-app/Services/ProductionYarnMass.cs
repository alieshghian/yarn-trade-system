using TextilePricingApp.Models;

namespace TextilePricingApp.Services;

public static class ProductionYarnMass
{
    public const decimal PetFilmDensity = 1.39m;

    public static decimal FlatStripTex(decimal thicknessMicrons, decimal cutsPerInch, decimal density) =>
        25.4m / cutsPerInch * thicknessMicrons * density;

    public static int CountTypes(ProductionBeamInput beam, IReadOnlyDictionary<int, ProductionYarn> yarns) =>
        beam.Steps.Where(step => step.YarnId is int id && yarns.ContainsKey(id))
            .Select(step => yarns[step.YarnId!.Value])
            .DistinctBy(yarn => (
                Material: yarn.YarnType.Trim().ToUpperInvariant(),
                Tex: yarn.UnratedLame ? 0 : decimal.Round(ProductionEstimator.Tex(yarn.CountSystem, yarn.Count, yarn.Plies, yarn.SinglePlyCount), 6),
                UnratedMaterial: yarn.UnratedLame ? yarn.MaterialId : 0,
                yarn.Plies,
                Kind: yarn.Details?.Specification.Kind ?? ProductionYarnKind.Ordinary,
                Components: string.Join("|", yarn.Details?.Specification.Components
                    .Select(component => component.Material?.Trim().ToUpperInvariant()).Order(StringComparer.Ordinal).ToArray() ?? [])))
            .Count();

    public static (decimal Tex, ProductionYarnDetails? Details) Resolve(ProductionYarnApproval input)
    {
        var spec = input.Specification;
        if (input.Plies is < 1 or > 100 || !Enum.IsDefined(spec.Kind) || spec.Reference?.Length > 200 ||
            spec.MetersPerKg is < 0 or (> 0 and < 1) or > 100_000_000 ||
            spec.StripMetersPerKg is < 0 or (> 0 and < 1) or > 100_000_000 ||
            spec.ThicknessMicrons is < 0 or > 10_000 ||
            spec.CutsPerInch is < 0 or (> 0 and < 1) or > 10_000 || spec.Density is < 0 or > 30 ||
            spec.StripMetersPerMeter is < 0 or > 25 || spec.Components.Count > 12)
            throw new ArgumentException("مشخصات فنی نخ خارج از محدودهٔ معتبر است.");

        if (spec.Kind == ProductionYarnKind.Ordinary)
            return (ProductionEstimator.Tex(input.CountSystem, input.Count, input.Plies, input.SinglePlyCount), null);

        spec.Components.RemoveAll(component => component.Count == 0 && string.IsNullOrWhiteSpace(component.Material));
        foreach (var component in spec.Components)
        {
            if (string.IsNullOrWhiteSpace(component.Material) || component.Material.Length > 80 ||
                component.MetersPerMeter is < 0 or > 25)
                throw new ArgumentException("جنس و نسبت طول جزء لامه را بررسی کنید.");
            ProductionEstimator.Tex(component.System, component.Count, component.Ends, true);
        }

        if (spec.MetersPerKg > 0)
            return (1_000_000 / spec.MetersPerKg, new(spec, "yield", false));
        if (input.Count != 0)
            return (ProductionEstimator.Tex(input.CountSystem, input.Count, 1, false), new(spec, "finished-count", false));

        var measuredStrip = spec.Kind == ProductionYarnKind.Lame && spec.StripMetersPerKg > 0;
        if (!measuredStrip && (spec.ThicknessMicrons <= 0 || spec.Density <= 0 || (!spec.RoundWire && spec.CutsPerInch <= 0)))
            throw new ArgumentException("نمرهٔ نهایی، متر بر کیلو یا مشخصات معتبر سیم را وارد کنید.");

        var stripTex = measuredStrip ? 1_000_000 / spec.StripMetersPerKg : GeometricTex(spec);
        if (spec.Kind == ProductionYarnKind.Metallic)
            return (stripTex, new(spec, "geometry", true));

        if (spec.Components.Count == 0)
            throw new ArgumentException("برای برآورد لامه دست‌کم یک نخ حامل وارد کنید.");
        var tex = stripTex * LengthRatio(spec.StripMetersPerMeter);
        foreach (var component in spec.Components)
            tex += ProductionEstimator.Tex(component.System, component.Count, component.Ends, true) * LengthRatio(component.MetersPerMeter);
        return (tex, new(spec, "components", true));
    }

    private static decimal LengthRatio(decimal value) => value == 0 ? 1 : value;

    private static decimal GeometricTex(ProductionYarnSpecification spec) => spec.RoundWire
        ? (decimal)Math.PI * spec.ThicknessMicrons * spec.ThicknessMicrons * spec.Density / 4000
        : FlatStripTex(spec.ThicknessMicrons, spec.CutsPerInch, spec.Density);
}
