using System.Text.RegularExpressions;

namespace Spar.Workplace.Security;

/// <summary>
/// Sri Lankan National Identity Card numbers.
///   New format (2016+): 12 digits  YYYY DDD SSSS C   e.g. 199316600268
///   Old format:          9 digits + V/X  YY DDD SSS C V   e.g. 931660268V
/// DDD is the day of the year of birth (counted as if every year had 29 February); women add 500.
/// The same person's old and new numbers have the same canonical (12-digit) form:
///   931660268V  →  19 93 166 0 026 8  →  199316600268
/// Same rules as SLNIC in wwwroot/js/spar-extensions.js.
/// </summary>
public static partial class SriLankaNic
{
    public sealed record Result(bool Ok, string? Error, string Canonical, string Format, DateOnly? DateOfBirth, string Gender);

    private static readonly int[] DaysBefore = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335]; // leap-year calendar

    [GeneratedRegex(@"^(\d{2})(\d{3})(\d{3})(\d)([VX])$")] private static partial Regex Old();
    [GeneratedRegex(@"^(\d{4})(\d{3})(\d{4})(\d)$")] private static partial Regex New();
    [GeneratedRegex(@"[\s\-\./_,]")] private static partial Regex Separators();

    public static string Clean(string? raw) => Separators().Replace(raw ?? "", "").ToUpperInvariant();

    public static Result Parse(string? raw)
    {
        var s = Clean(raw);
        Result Bad(string why) => new(false, why, s, "", null, "");
        if (s.Length == 0) return Bad("Enter the NIC number.");
        int year, day; string canonical, format;
        var m = Old().Match(s);
        if (m.Success)
        {
            year = 1900 + int.Parse(m.Groups[1].Value); day = int.Parse(m.Groups[2].Value);
            canonical = "19" + m.Groups[1].Value + m.Groups[2].Value + "0" + m.Groups[3].Value + m.Groups[4].Value;
            format = "OLD";
        }
        else if ((m = New().Match(s)).Success)
        {
            year = int.Parse(m.Groups[1].Value); day = int.Parse(m.Groups[2].Value);
            canonical = s; format = "NEW";
        }
        else return Bad($"'{s}' is not a Sri Lankan NIC. Use 12 digits (e.g. 199316600268) or 9 digits followed by V or X (e.g. 931660268V).");

        var gender = "Male";
        if (day > 500) { gender = "Female"; day -= 500; }
        if (day is < 1 or > 366) return Bad($"NIC {s} is not valid: the day-of-birth number must be 001–366 (men) or 501–866 (women).");
        if (year < 1900 || year > DateTime.Today.Year) return Bad($"NIC {s} is not valid: birth year {year} is not possible.");
        var month = 11;
        while (DaysBefore[month] >= day) month--;
        var dom = day - DaysBefore[month];
        if (month == 1 && dom == 29 && !DateTime.IsLeapYear(year)) return Bad($"NIC {s} is not valid: 29 February {year} does not exist.");
        var dob = new DateOnly(year, month + 1, dom);
        if (dob > DateOnly.FromDateTime(DateTime.Today)) return Bad($"NIC {s} is not valid: the date of birth is in the future.");
        return new(true, null, canonical, format, dob, gender);
    }
}
