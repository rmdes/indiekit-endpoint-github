# @rmdes/indiekit-endpoint-github

GitHub activity endpoint for Indiekit. Collect your repositories, commits, contributions and stars, and publish them as data.

The plug-in collects and publishes. It does not add a page to your website: your theme does that, whatever it is built with. See [Show it on your website](#show-it-on-your-website).

The data is public: anyone who knows the address can read it. It never includes private repositories or their activity, even when your token can read them. Only the dashboard, once you are signed in, shows those.

## Installation

```bash
npm install @rmdes/indiekit-endpoint-github
```

## Configuration

Add to your `indiekit.config.js`:

```javascript
export default {
  plugins: ["@rmdes/indiekit-endpoint-github"],
  "@rmdes/indiekit-endpoint-github": {
    username: "your-username",
    featuredRepos: ["owner/repository"],
  },
};
```

| Option | Type | Description |
| :--- | :--- | :--- |
| `username` | `string` | Your GitHub username. **Required**, defaults to the `GITHUB_USERNAME` environment variable. |
| `token` | `string` | GitHub personal access token. _Optional_, defaults to the `GITHUB_TOKEN` environment variable. Without one, GitHub allows 60 requests an hour, and the full list of stars is not collected. |
| `mountPath` | `string` | Path to the plug-in. _Optional_, defaults to `/github`. |
| `featuredRepos` | `Array<string>` | Repositories to show with their latest commits. _Optional_. |
| `repos` | `Array<string>` | Repositories to list activity for. _Optional_, by default activity comes from the people and repositories you follow. |
| `limits` | `object` | How many items to return: `commits` (10), `stars` (20), `contributions` (10), `activity` (20) and `repos` (10). _Optional_. |
| `cacheTtl` | `number` | How long to keep GitHub's answers, in milliseconds. _Optional_, defaults to `900000` (15 minutes). |

## Requirements

- **Indiekit:** `>=1.0.0-beta.25`
- **Database:** only for the full list of stars, any [database adapter](https://getindiekit.com/api/add-collection) Indiekit offers
- **Node.js:** `>=22.1`

## Data

| Address | Contents |
| :--- | :--- |
| `/github/api/repos` | `repos`: your repositories, last updated first, without forks |
| `/github/api/commits` | `commits`: your latest commits |
| `/github/api/contributions` | `contributions`: pull requests and issues you opened |
| `/github/api/featured` | `featured`: the `featuredRepos`, each with its latest `commits` |
| `/github/api/stars` | `stars`: repositories you starred last |
| `/github/api/activity` | `activity`: what others did |
| `/github/api/starred/all` | `stars`: every repository you starred, with your public lists. Needs a token and a database, and is updated every 6 hours. |
| `/github/api/starred/recent?since=` | `stars`: those added after an ISO 8601 date |
| `/github/api/changelog?days=30` | `commits`: to those of your repositories that have `indiekit` in their name |

When GitHub refuses a request, `repos`, `commits`, `contributions` and `stars` answer with an error status, so that a site build stops instead of publishing an empty page.

## Show it on your website

Read the data when your site builds, and rebuild it on a schedule: a new commit does not trigger a build the way publishing a post does. Replace `https://indiekit.example` with the address of your Indiekit server.

The examples put the page at `/code/`. If Indiekit and your website share one domain, `/github` belongs to the plug-in. They show repositories; the other data works the same way.

### Eleventy

`_data/github.js`:

```js
export default async function () {
  const response = await fetch("https://indiekit.example/github/api/repos");
  if (!response.ok) throw new Error(`GitHub: ${response.status}`);
  return response.json();
}
```

`code.njk`, in your content directory:

```njk
---
title: Code
permalink: /code/
---
<ul>
{% for repo in github.repos %}
  <li>
    <a href="{{ repo.html_url }}">{{ repo.name }}</a>
    {{ repo.description }}
  </li>
{% endfor %}
</ul>
```

### Hugo

`content/code.md`:

```md
---
title: Code
layout: code
---
```

`layouts/_default/code.html`:

```go-html-template
{{ define "main" }}
{{ $url := "https://indiekit.example/github/api/repos" }}
{{ with try (resources.GetRemote $url) }}
  {{ with .Err }}
    {{ errorf "GitHub: %s" . }}
  {{ else with .Value }}
    {{ $data := . | transform.Unmarshal (dict "format" "json") }}
    <ul>
    {{ range $data.repos }}
      <li>
        <a href="{{ .html_url }}">{{ .name }}</a>
        {{ .description }}
      </li>
    {{ end }}
    </ul>
  {{ else }}
    {{ errorf "GitHub: nothing at %s" $url }}
  {{ end }}
{{ end }}
{{ end }}
```

Hugo keeps what it downloads: build with `--ignoreCache`, or set `maxAge` for `getresource` under [caches](https://gohugo.io/configuration/caches/).

Hugo does not read from `localhost` or a private address by default. To try this with Indiekit on your own machine, allow its address:

```sh
HUGO_SECURITY_HTTP_URLS='^http://localhost:3000/' hugo --ignoreCache
```

### Jekyll

Jekyll cannot read an address itself. Download the file before each build:

```sh
curl -fsS https://indiekit.example/github/api/repos -o _data/code.json
```

`code.html`:

```liquid
---
title: Code
permalink: /code/
---
<ul>
{% for repo in site.data.code.repos %}
  <li>
    <a href="{{ repo.html_url }}">{{ repo.name | escape }}</a>
    {{ repo.description | escape }}
  </li>
{% endfor %}
</ul>
```

## License

MIT
