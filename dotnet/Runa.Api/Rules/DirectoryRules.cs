using System.Text;
using System.Text.RegularExpressions;
using Runa.Api.Data;

namespace Runa.Api.Rules;

// Finds an agent's owner in the employee directory.
public static class DirectoryRules
{
    // Makes names easy to compare: "Bjørn  Åsen" becomes "bjorn asen".
    public static string NameKey(string name)
    {
        // Split letters from their accents, then drop the accents.
        string separated = name.Normalize(NormalizationForm.FormKD);
        var text = new StringBuilder();

        foreach (char letter in separated)
        {
            bool isAccent = letter >= '\u0300' && letter <= '\u036f';

            if (!isAccent)
            {
                text.Append(letter);
            }
        }

        string key = text.ToString().ToLowerInvariant();
        key = key.Replace("ø", "o").Replace("æ", "ae").Replace("ß", "ss");
        key = Regex.Replace(key, @"[^\p{L}\p{N}@.\-' ]+", " ");
        key = Regex.Replace(key, @"\s+", " ");
        return key.Trim();
    }

    // The owner can be typed as a name or as an email address.
    public static DirectoryPerson? FindOwner(string? ownerName, List<DirectoryPerson> people)
    {
        if (string.IsNullOrEmpty(ownerName))
        {
            return null;
        }

        string trimmed = ownerName.Trim();
        bool isEmail = trimmed.Contains('@');

        foreach (var person in people)
        {
            if (isEmail && person.Email == trimmed.ToLowerInvariant())
            {
                return person;
            }

            if (!isEmail && NameKey(person.FullName) == NameKey(trimmed))
            {
                return person;
            }
        }

        return null;
    }
}
