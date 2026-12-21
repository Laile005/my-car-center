param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[0-9a-fA-F]{7,40}$')]
    [string]$SinceCommit,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$origin = 'https://yamamoto-mycar.com'
# IndexNow ownership keys are intentionally published at the site root.
$key = '4790583ae7fc4df9b00257c218e477e0'
$keyUrl = "$origin/$key.txt"
[xml]$sitemap = [IO.File]::ReadAllText((Join-Path $root 'sitemap.xml'))
$publicUrls = @($sitemap.urlset.url | ForEach-Object { [string]$_.loc })
$changed = @(git -C $root -c core.quotepath=false diff --name-only $SinceCommit -- '*.html')
if ($LASTEXITCODE -ne 0) { throw 'Could not identify changed HTML pages.' }

$selected = @()
foreach ($relative in $changed) {
    $file = Join-Path $root $relative
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { continue }
    $html = [IO.File]::ReadAllText($file)
    $match = [regex]::Match($html, '<link\s+rel="canonical"\s+href="([^"]+)"', 'IgnoreCase')
    if (-not $match.Success) { continue }
    $url = $match.Groups[1].Value
    if ($publicUrls -notcontains $url) { continue }
    $parsed = [Uri]$url
    if ($parsed.Scheme -ne 'https' -or $parsed.Authority -ne 'yamamoto-mycar.com') { throw "Unexpected sitemap URL: $url" }
    $selected += [pscustomobject]@{ Url = $url; Html = $html }
}
$selected = @($selected | Sort-Object Url -Unique)
if ($selected.Count -eq 0) {
    Write-Output 'No changed canonical pages in the sitemap.'
    return
}
$selected | ForEach-Object { Write-Output $_.Url }
if ($DryRun) { Write-Output "Dry run: $($selected.Count) URL(s); no requests sent."; return }

function Read-PublicText([string]$url) {
    $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 20 -MaximumRedirection 0 -Headers @{'Cache-Control'='no-cache'}
    if ($response.StatusCode -ne 200) { throw "URL not live: $url" }
    return [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray())
}

function Normalize-Html([string]$html, [string]$url) {
    $normalized = [regex]::Replace($html.TrimStart([char]0xFEFF), '\r\n', [string][char]10)
    if ($url -in @("$origin/", "$origin/recruit")) {
        # Netlify Pretty URLs rewrites root-level index.html links to equivalent root links.
        $normalized = $normalized -creplace 'href="index\.html(#[^"]*)?"', 'href="/$1"'
        $normalized = $normalized -creplace "href='(/(?:#[^']*)?)'", 'href="$1"'
    }
    return $normalized
}

if ((Read-PublicText $keyUrl).Trim() -ne $key) { throw 'IndexNow key not yet published.' }
[xml]$liveSitemap = Read-PublicText "$origin/sitemap.xml"
$liveUrls = @($liveSitemap.urlset.url | ForEach-Object { [string]$_.loc })
foreach ($page in $selected) {
    if ($liveUrls -notcontains $page.Url) { throw "URL absent from live sitemap: $($page.Url)" }
    if ((Normalize-Html (Read-PublicText $page.Url) $page.Url) -cne (Normalize-Html $page.Html $page.Url)) {
        throw "Published page does not yet match local HTML: $($page.Url)"
    }
}
$payload = @{
    host = 'yamamoto-mycar.com'
    key = $key
    keyLocation = $keyUrl
    urlList = @($selected | ForEach-Object { $_.Url })
} | ConvertTo-Json -Depth 4 -Compress
$result = Invoke-WebRequest -UseBasicParsing -Method Post -Uri 'https://api.indexnow.org/indexnow' -ContentType 'application/json; charset=utf-8' -Body $payload -TimeoutSec 30
if ($result.StatusCode -notin @(200, 202)) { throw "Unexpected IndexNow HTTP $($result.StatusCode)" }
Write-Output "IndexNow HTTP $($result.StatusCode); $($selected.Count) URL(s) received. Indexing and AI citation are not guaranteed."
