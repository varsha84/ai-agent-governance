using System.Globalization;

namespace Runa.Api.Rules;

public static class Format
{
    // Dates are sent as text, for example "2026-11-22T10:15:00.000Z".
    public static string Date(DateTime value)
    {
        return value.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
    }

    // Some saved texts contain the placeholder "<host>". Put the real address in.
    public static string WithRealHost(string text, string publicBaseUrl)
    {
        string baseUrl = publicBaseUrl.TrimEnd('/');
        string host = new Uri(baseUrl).Authority;

        text = text.Replace("https://<host>", baseUrl);
        text = text.Replace("<host>", host);
        return text;
    }
}
