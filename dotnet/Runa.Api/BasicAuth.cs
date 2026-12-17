using System.Security.Cryptography;
using System.Text;

namespace Runa.Api;

// One shared password for the dashboard. Any user name is accepted.
public static class BasicAuth
{
    public static bool IsAllowed(HttpRequest request, string expectedPassword)
    {
        // No password configured means nobody gets in.
        if (expectedPassword == "")
        {
            return false;
        }

        // The browser sends: "Basic " + base64("username:password")
        string header = request.Headers.Authorization.ToString();

        if (!header.StartsWith("Basic ", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        string decoded;

        try
        {
            byte[] bytes = Convert.FromBase64String(header.Substring("Basic ".Length).Trim());
            decoded = Encoding.UTF8.GetString(bytes);
        }
        catch (FormatException)
        {
            return false;
        }

        int colon = decoded.IndexOf(':');

        if (colon < 0)
        {
            return false;
        }

        string givenPassword = decoded.Substring(colon + 1);

        // Compare in a way that takes the same time for right and wrong passwords.
        byte[] given = SHA256.HashData(Encoding.UTF8.GetBytes(givenPassword));
        byte[] expected = SHA256.HashData(Encoding.UTF8.GetBytes(expectedPassword));

        return CryptographicOperations.FixedTimeEquals(given, expected);
    }
}
