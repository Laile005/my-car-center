param(
  [string]$Ga4PropertyId,
  [string]$Ga4ServiceAccount,
  [string]$SearchConsoleSiteUrl,
  [string]$ClarityToken,
  [string]$ClarityProjectId,
  [string]$Output,
  [string]$DataDir,
  [string]$StartDate = '7daysAgo',
  [string]$EndDate = 'today',
  [string]$SearchConsoleStartDate,
  [string]$SearchConsoleEndDate,
  [ValidateRange(10, 25000)]
  [int]$SearchConsoleRowLimit = 1000,
  [switch]$Help
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
. (Join-Path $PSScriptRoot 'search-intent-summary.ps1')

function Get-DefaultSecrets {
  $secretPath = Join-Path $env:USERPROFILE 'Codex\.codex-secrets\marketing-report-secrets.json'
  if (-not (Test-Path $secretPath)) { return $null }
  return Get-Content -Raw -LiteralPath $secretPath | ConvertFrom-Json
}

function Get-Value {
  param(
    [string]$Explicit,
    [string]$EnvName,
    [object]$Secrets,
    [string]$SecretProperty
  )

  if ($Explicit) { return $Explicit }
  $envValue = [Environment]::GetEnvironmentVariable($EnvName)
  if ($envValue) { return $envValue }
  if ($Secrets -and $Secrets.PSObject.Properties.Name -contains $SecretProperty) {
    return [string]$Secrets.$SecretProperty
  }
  return $null
}

function Show-Help {
  @(
    'Usage:',
    '  powershell -ExecutionPolicy Bypass -File .\scripts\weekly-marketing-report.ps1 [options]',
    '',
    'Options:',
    '  -Ga4PropertyId <id>       Google Analytics 4 property ID',
    '  -Ga4ServiceAccount <path> Google credential JSON path',
    '  -SearchConsoleSiteUrl <url> Search Console property (default: sc-domain:yamamoto-mycar.com)',
    '  -ClarityToken <token>     Microsoft Clarity Data Export token',
    '  -ClarityProjectId <id>    Optional Clarity project id',
    '  -Output <path>            Markdown output path',
    '  -DataDir <path>           Raw JSON output directory',
    '  -StartDate <date>         GA4 start date (default: 7daysAgo)',
    '  -EndDate <date>           GA4 end date (default: today)',
    '  -SearchConsoleStartDate <date> Search Console start date (default: 9 days ago)',
    '  -SearchConsoleEndDate <date>   Search Console end date (default: 3 days ago)',
    '  -SearchConsoleRowLimit <int>   Rows saved per query/page report (default: 1000)',
    '  -Help                     Show this help',
    '',
    'Fallbacks:',
    '  $env:MCC_GA4_PROPERTY_ID',
    '  $env:GOOGLE_APPLICATION_CREDENTIALS',
  '  User ADC file created by `gcloud auth application-default login`',
    '  $env:MCC_CLARITY_TOKEN',
    '  $env:MCC_CLARITY_PROJECT_ID',
    '  C:\Users\ko0v0\Codex\.codex-secrets\marketing-report-secrets.json'
  ) | ForEach-Object { Write-Output $_ }
}

if (-not ('JwtRsaSigner' -as [type])) {
  Add-Type -Language CSharp -TypeDefinition @"
using System;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

public static class JwtRsaSigner
{
    public static string Sign(string pem, string clientEmail, string scope, string keyId)
    {
        string header = string.IsNullOrEmpty(keyId)
            ? "{\"alg\":\"RS256\",\"typ\":\"JWT\"}"
            : "{\"alg\":\"RS256\",\"typ\":\"JWT\",\"kid\":\"" + EscapeJson(keyId) + "\"}";

        long now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        string payload = "{\"iss\":\"" + EscapeJson(clientEmail) + "\",\"scope\":\"" + EscapeJson(scope) + "\",\"aud\":\"https://oauth2.googleapis.com/token\",\"iat\":" + now.ToString(CultureInfo.InvariantCulture) + ",\"exp\":" + (now + 3600).ToString(CultureInfo.InvariantCulture) + "}";
        string signingInput = Base64UrlEncode(Encoding.UTF8.GetBytes(header)) + "." + Base64UrlEncode(Encoding.UTF8.GetBytes(payload));

        RSAParameters parameters = ParsePrivateKey(pem);
        using (RSACryptoServiceProvider rsa = new RSACryptoServiceProvider())
        {
            rsa.ImportParameters(parameters);
            byte[] hash;
            using (SHA256 sha = SHA256.Create())
            {
                hash = sha.ComputeHash(Encoding.ASCII.GetBytes(signingInput));
            }

            RSAPKCS1SignatureFormatter formatter = new RSAPKCS1SignatureFormatter(rsa);
            formatter.SetHashAlgorithm("SHA256");
            byte[] signature = formatter.CreateSignature(hash);
            return signingInput + "." + Base64UrlEncode(signature);
        }
    }

    private static string EscapeJson(string value)
    {
        return value.Replace("\\", "\\\\").Replace("\"", "\\\"");
    }

    private static string Base64UrlEncode(byte[] value)
    {
        return Convert.ToBase64String(value).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    private static RSAParameters ParsePrivateKey(string pem)
    {
        string clean = pem
            .Replace("-----BEGIN PRIVATE KEY-----", string.Empty)
            .Replace("-----END PRIVATE KEY-----", string.Empty)
            .Replace("-----BEGIN RSA PRIVATE KEY-----", string.Empty)
            .Replace("-----END RSA PRIVATE KEY-----", string.Empty)
            .Replace("\r", string.Empty)
            .Replace("\n", string.Empty)
            .Trim();

        byte[] der = Convert.FromBase64String(clean);
        DerReader outer = new DerReader(der);
        DerReader sequence = outer.ReadSequence();
        sequence.ReadInteger();
        sequence.SkipElement();
        byte[] pkcs1 = sequence.ReadOctetString();
        return ParsePkcs1(pkcs1);
    }

    private static RSAParameters ParsePkcs1(byte[] pkcs1)
    {
        DerReader reader = new DerReader(pkcs1);
        DerReader sequence = reader.ReadSequence();
        sequence.ReadInteger();

        RSAParameters p = new RSAParameters();
        p.Modulus = TrimLeadingZero(sequence.ReadInteger());
        p.Exponent = TrimLeadingZero(sequence.ReadInteger());
        p.D = TrimLeadingZero(sequence.ReadInteger());
        p.P = TrimLeadingZero(sequence.ReadInteger());
        p.Q = TrimLeadingZero(sequence.ReadInteger());
        p.DP = TrimLeadingZero(sequence.ReadInteger());
        p.DQ = TrimLeadingZero(sequence.ReadInteger());
        p.InverseQ = TrimLeadingZero(sequence.ReadInteger());
        return p;
    }

    private static byte[] TrimLeadingZero(byte[] value)
    {
        int index = 0;
        while (index < value.Length - 1 && value[index] == 0x00)
        {
            index++;
        }

        if (index == 0)
        {
            return value;
        }

        byte[] result = new byte[value.Length - index];
        Buffer.BlockCopy(value, index, result, 0, result.Length);
        return result;
    }

    private sealed class DerReader
    {
        private readonly byte[] data;
        private int position;

        public DerReader(byte[] data)
        {
            this.data = data;
            this.position = 0;
        }

        public DerReader ReadSequence()
        {
            return new DerReader(ReadElement(0x30));
        }

        public byte[] ReadInteger()
        {
            return ReadElement(0x02);
        }

        public byte[] ReadOctetString()
        {
            return ReadElement(0x04);
        }

        public void SkipElement()
        {
            ReadTag();
            int length = ReadLength();
            EnsureAvailable(length);
            position += length;
        }

        private byte[] ReadElement(byte expectedTag)
        {
            byte tag = ReadTag();
            if (tag != expectedTag)
            {
                throw new CryptographicException("Unexpected DER tag");
            }

            int length = ReadLength();
            return ReadBytes(length);
        }

        private byte ReadTag()
        {
            EnsureAvailable(1);
            return data[position++];
        }

        private int ReadLength()
        {
            EnsureAvailable(1);
            int first = data[position++];
            if ((first & 0x80) == 0)
            {
                return first;
            }

            int byteCount = first & 0x7F;
            if (byteCount <= 0 || byteCount > 4)
            {
                throw new CryptographicException("Invalid DER length");
            }

            EnsureAvailable(byteCount);
            int length = 0;
            for (int i = 0; i < byteCount; i++)
            {
                length = (length << 8) | data[position++];
            }

            return length;
        }

        private byte[] ReadBytes(int count)
        {
            EnsureAvailable(count);
            byte[] result = new byte[count];
            Buffer.BlockCopy(data, position, result, 0, count);
            position += count;
            return result;
        }

        private void EnsureAvailable(int count)
        {
            if (position + count > data.Length)
            {
                throw new CryptographicException("Unexpected end of DER data");
            }
        }
    }
}
"@
}

function Invoke-JsonApi {
  param(
    [string]$Uri,
    [string]$Method,
    [hashtable]$Headers,
    [object]$Body
  )

  try {
    if ($null -ne $Body) {
      $json = $Body | ConvertTo-Json -Depth 20 -Compress
      return Invoke-RestMethod -Method $Method -Uri $Uri -Headers $Headers -ContentType 'application/json' -Body $json
    }

    return Invoke-RestMethod -Method $Method -Uri $Uri -Headers $Headers
  }
  catch {
    $detail = $null
    if ($_.Exception.Response) {
      try {
        $stream = $_.Exception.Response.GetResponseStream()
        if ($stream) {
          $reader = New-Object IO.StreamReader($stream)
          $detail = $reader.ReadToEnd()
        }
      }
      catch {
        $detail = $null
      }
    }

    if ($detail) {
      throw ("Request failed [{0} {1}]: {2}; Body: {3}" -f $Method, $Uri, $_.Exception.Message, $detail)
    }

    throw ("Request failed [{0} {1}]: {2}" -f $Method, $Uri, $_.Exception.Message)
  }
}

function Build-MarkdownTable {
  param(
    [string[]]$Headers,
    [object[][]]$Rows
  )

  if (-not $Rows -or $Rows.Count -eq 0) {
    $Rows = @(@('No data'))
  }

  $widths = for ($i = 0; $i -lt $Headers.Count; $i++) {
    $max = $Headers[$i].Length
    foreach ($row in $Rows) {
      $cell = if ($i -lt $row.Count) { [string]$row[$i] } else { '' }
      if ($cell.Length -gt $max) { $max = $cell.Length }
    }
    $max
  }

  function Render-Row {
    param([object[]]$Cells)
    $cells = for ($i = 0; $i -lt $Headers.Count; $i++) {
      $value = if ($i -lt $Cells.Count) { [string]$Cells[$i] } else { '' }
      $value.PadRight($widths[$i])
    }
    '| ' + ($cells -join ' | ') + ' |'
  }

  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add((Render-Row $Headers))
  $lines.Add('| ' + (($widths | ForEach-Object { '-' * $_ }) -join ' | ') + ' |')
  foreach ($row in $Rows) {
    $lines.Add((Render-Row @($row)))
  }
  return $lines -join "`n"
}

function Get-ScalarProperties {
  param([object]$Item)
  $properties = @()
  if (-not $Item) { return $properties }
  foreach ($prop in $Item.PSObject.Properties) {
    if ($null -eq $prop.Value) { continue }
    if ($prop.Value -is [string] -or $prop.Value -is [ValueType]) {
      $properties += $prop.Name
    }
  }
  return $properties
}

function Format-ObjectRows {
  param(
    [object[]]$Items,
    [int]$Limit = 5
  )

  $selected = @($Items | Select-Object -First $Limit)
  $headers = @()
  foreach ($item in $selected) {
    foreach ($name in (Get-ScalarProperties $item)) {
      if ($headers -notcontains $name) { $headers += $name }
    }
  }

  if ($headers.Count -eq 0) {
    return @{ Headers = @('Value'); Rows = @(@('No scalar fields found')) }
  }

  $rows = @()
  foreach ($item in $selected) {
    $row = @()
    foreach ($header in $headers) {
      $property = $item.PSObject.Properties[$header]
      $value = if ($property) { $property.Value } else { $null }
      if ($null -eq $value) {
        $row += ''
      }
      elseif ($value -is [string] -or $value -is [ValueType]) {
        $row += [string]$value
      }
      else {
        $row += ($value | ConvertTo-Json -Compress -Depth 4)
      }
    }
    $rows += ,$row
  }

  return @{ Headers = $headers; Rows = $rows }
}

function Get-ClarityMetricSections {
  param(
    [object]$Response,
    [int]$Limit = 3
  )

  $sections = New-Object System.Collections.Generic.List[object]
  if (-not $Response) { return $sections }

  $metrics = @()
  if ($Response -is [System.Array]) {
    $metrics = @($Response)
  }
  elseif ($Response.PSObject.Properties.Name -contains 'metricName') {
    $metrics = @($Response)
  }

  foreach ($metric in ($metrics | Select-Object -First $Limit)) {
    $name = if ($metric.metricName) { [string]$metric.metricName } else { 'Clarity metric' }
    $info = @()
    if ($metric.PSObject.Properties.Name -contains 'information' -and $metric.information) {
      $info = @($metric.information)
    }
    $sections.Add([pscustomobject]@{
      Name = $name
      Rows = $info
    })
  }

  return $sections
}

function Write-Section {
  param(
    [System.Collections.Generic.List[string]]$Lines,
    [string]$Title,
    [string]$Body
  )

  $Lines.Add("## $Title")
  $Lines.Add('')
  foreach ($line in $Body -split "`n") {
    $Lines.Add($line)
  }
  $Lines.Add('')
}


function Get-GoogleAccessToken {
  param(
    [Parameter(Mandatory = $true)]
    [string]$CredentialPath,
    [Parameter(Mandatory = $true)]
    [string]$Scope
  )

  $credential = Get-Content -Raw -LiteralPath $CredentialPath | ConvertFrom-Json
  if ($credential.type -eq 'service_account' -or ($credential.PSObject.Properties.Name -contains 'private_key' -and $credential.PSObject.Properties.Name -contains 'client_email')) {
    if (-not $credential.client_email -or -not $credential.private_key) {
      throw 'Service account JSON must contain client_email and private_key'
    }

    $jwt = [JwtRsaSigner]::Sign(
      $credential.private_key,
      $credential.client_email,
      $Scope,
      $credential.private_key_id
    )

    $tokenResponse = Invoke-JsonApi -Uri 'https://oauth2.googleapis.com/token' -Method 'Post' -Headers @{} -Body @{
      grant_type = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
      assertion = $jwt
    }

    if (-not $tokenResponse.access_token) {
      throw 'Failed to obtain GA4 access token from service account'
    }

    return [pscustomobject]@{
      AccessToken = $tokenResponse.access_token
      Mode = 'service_account'
      CredentialEmail = $credential.client_email
    }
  }

  if ($credential.type -eq 'authorized_user' -or $credential.PSObject.Properties.Name -contains 'refresh_token') {
    if (-not $credential.refresh_token) {
      throw 'Authorized user credentials must contain refresh_token'
    }

    $clientId = $credential.client_id
    $clientSecret = $credential.client_secret
    if (-not $clientId -or -not $clientSecret) {
      throw 'Authorized user credentials must contain client_id and client_secret'
    }

    $tokenResponse = Invoke-JsonApi -Uri 'https://oauth2.googleapis.com/token' -Method 'Post' -Headers @{} -Body @{
      client_id = $clientId
      client_secret = $clientSecret
      refresh_token = $credential.refresh_token
      grant_type = 'refresh_token'
    }

    if (-not $tokenResponse.access_token) {
      throw 'Failed to obtain GA4 access token from user credentials'
    }

    return [pscustomobject]@{
      AccessToken = $tokenResponse.access_token
      Mode = 'authorized_user'
      CredentialEmail = $credential.client_id
    }
  }

  throw 'Unsupported Google credential file. Expected service_account or authorized_user JSON.'
}

if ($Help) {
  Show-Help
  return
}

$secrets = Get-DefaultSecrets
$ga4PropertyId = Get-Value -Explicit $Ga4PropertyId -EnvName 'MCC_GA4_PROPERTY_ID' -Secrets $secrets -SecretProperty 'ga4PropertyId'
$ga4ServiceAccount = Get-Value -Explicit $Ga4ServiceAccount -EnvName 'GOOGLE_APPLICATION_CREDENTIALS' -Secrets $secrets -SecretProperty 'ga4ServiceAccount'
$defaultGa4ServiceAccount = Join-Path $env:USERPROFILE 'Codex\.codex-secrets\yamamoto-mycar-ga4.json'
if ((-not $ga4ServiceAccount -or -not (Test-Path $ga4ServiceAccount)) -and (Test-Path $defaultGa4ServiceAccount)) {
  $ga4ServiceAccount = $defaultGa4ServiceAccount
}
$searchConsoleSiteUrl = Get-Value -Explicit $SearchConsoleSiteUrl -EnvName 'MCC_SEARCH_CONSOLE_SITE_URL' -Secrets $secrets -SecretProperty 'searchConsoleSiteUrl'
$searchConsoleSiteUrl = if ($searchConsoleSiteUrl) { $searchConsoleSiteUrl } else { 'sc-domain:yamamoto-mycar.com' }
$clarityToken = Get-Value -Explicit $ClarityToken -EnvName 'MCC_CLARITY_TOKEN' -Secrets $secrets -SecretProperty 'clarityToken'
$clarityProjectId = Get-Value -Explicit $ClarityProjectId -EnvName 'MCC_CLARITY_PROJECT_ID' -Secrets $secrets -SecretProperty 'clarityProjectId'

$missing = New-Object System.Collections.Generic.List[string]
if (-not $ga4PropertyId) { $missing.Add('GA4 property id') }
if (-not $ga4ServiceAccount) { $missing.Add('GA4 credential JSON path') }
elseif (-not (Test-Path $ga4ServiceAccount)) { $missing.Add("Missing GA4 credential file: $ga4ServiceAccount") }
if (-not $clarityToken) { $missing.Add('Clarity token') }
if (-not $clarityProjectId) { $missing.Add('Clarity project id') }

if ($missing.Count -gt 0) {
  throw ('Missing prerequisites: ' + ($missing -join '; '))
}

$issues = New-Object System.Collections.Generic.List[string]
$gaSummary = $null
$gaChannels = $null
$gaPages = $null
$gaSources = $null
$gaAiJourneys = $null
$gaAiActions = $null
$crawlerReport = $null
$crawlerStatus = 'Not configured; this does not mean zero crawler visits.'
$aiSourcePattern = '^((openai|chatgpt|perplexity|claude|gemini|copilot|poe|deepseek|grok|mistral|you\.com|([a-z0-9-]+\.)*(chatgpt\.com|chat\.openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|poe\.com|deepseek\.com|grok\.com|chat\.mistral\.ai)) / .*|.+ / ai-assistant)$'
$usedCarSplitEvents = @('used_car_flow_click', 'used_car_phone_click', 'used_car_phone_dial')
$gaEvents = $null
$gaInquiryActions = $null
$gaPurchaseJourneys = $null
$searchConsoleSummary = $null
$searchConsoleQueries = $null
$searchConsolePages = $null
$searchConsolePurchaseQueries = $null
$searchConsoleSitemaps = $null
$searchConsoleGenerativeAi = @{}
$clarityResults = @{}

$outputPath = if ($Output) { [IO.Path]::GetFullPath((Join-Path $root $Output)) } else { Join-Path $root ('reports\marketing\weekly-report-{0}.md' -f (Get-Date -Format 'yyyy-MM-dd')) }
$latestPath = Join-Path $root 'reports\marketing\latest.md'
$dataDirPath = if ($DataDir) { [IO.Path]::GetFullPath((Join-Path $root $DataDir)) } else { Join-Path $root 'reports\marketing-data' }
$reportDate = Get-Date -Format 'yyyy-MM-dd'
$rawDir = Join-Path $dataDirPath $reportDate
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $outputPath) | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $latestPath) | Out-Null
New-Item -ItemType Directory -Force -Path $rawDir | Out-Null

try {
  $gaAuth = Get-GoogleAccessToken -CredentialPath $ga4ServiceAccount -Scope 'https://www.googleapis.com/auth/analytics.readonly'
  $gaHeaders = @{ Authorization = "Bearer $($gaAuth.AccessToken)" }
  $gaDateRange = @{ startDate = $StartDate; endDate = $EndDate }
  $gaBase = "https://analyticsdata.googleapis.com/v1beta/properties/${ga4PropertyId}:runReport"

  $gaSummary = Invoke-JsonApi -Uri $gaBase -Method 'Post' -Headers $gaHeaders -Body @{
    dateRanges = @($gaDateRange)
    metrics = @(
      @{ name = 'activeUsers' },
      @{ name = 'sessions' },
      @{ name = 'totalUsers' },
      @{ name = 'screenPageViews' },
      @{ name = 'eventCount' }
    )
  }

  $gaChannels = Invoke-JsonApi -Uri $gaBase -Method 'Post' -Headers $gaHeaders -Body @{
    dateRanges = @($gaDateRange)
    dimensions = @(@{ name = 'sessionDefaultChannelGroup' })
    metrics = @(@{ name = 'sessions' }, @{ name = 'activeUsers' }, @{ name = 'screenPageViews' })
    orderBys = @(@{ metric = @{ metricName = 'sessions' }; desc = $true })
    limit = 10
  }

  $gaPages = Invoke-JsonApi -Uri $gaBase -Method 'Post' -Headers $gaHeaders -Body @{
    dateRanges = @($gaDateRange)
    dimensions = @(@{ name = 'pagePathPlusQueryString' })
    metrics = @(@{ name = 'screenPageViews' }, @{ name = 'activeUsers' }, @{ name = 'sessions' })
    orderBys = @(@{ metric = @{ metricName = 'screenPageViews' }; desc = $true })
    limit = 10
  }

  $gaSources = Invoke-JsonApi -Uri $gaBase -Method 'Post' -Headers $gaHeaders -Body @{
    dateRanges = @($gaDateRange)
    dimensions = @(@{ name = 'sessionSourceMedium' })
    metrics = @(@{ name = 'sessions' })
    orderBys = @(@{ metric = @{ metricName = 'sessions' }; desc = $true })
    limit = 100
  }

  $trackedEvents = @(
    'phone_click', 'directions_click', 'goo_net_click', 'cta_click', 'article_card_click', 'llm_referral_visit',
    'recruit_link_click', 'indeed_apply_click', 'recruit_form_start', 'recruit_form_submit_start', 'recruit_form_submit_success',
    'recruit_form_submit_error', 'recruit_form_response_timeout', 'scroll_depth', 'recruit_entry_view',
    'sales_section_view', 'column_section_view', 'used_car_stock_view',
    'phone_prompt_open', 'phone_dial', 'used_car_consultation_click', 'used_car_consultation_view',
    'new_car_consultation_click', 'new_car_consultation_view', 'new_car_flow_click', 'new_car_guide_click', 'new_car_service_click'
  )

  $trackedEvents += $usedCarSplitEvents
  $gaEvents = Invoke-JsonApi -Uri $gaBase -Method 'Post' -Headers $gaHeaders -Body @{
    dateRanges = @($gaDateRange)
    dimensions = @(@{ name = 'eventName' })
    metrics = @(@{ name = 'eventCount' })
    dimensionFilter = @{ filter = @{ fieldName = 'eventName'; inListFilter = @{ values = $trackedEvents } } }
    orderBys = @(@{ metric = @{ metricName = 'eventCount' }; desc = $true })
    limit = 50
  }

  $inquiryEvents = @(
    'phone_prompt_open', 'phone_dial', 'phone_click', 'directions_click', 'goo_net_click', 'used_car_consultation_click', 'new_car_consultation_click',
    'indeed_apply_click', 'recruit_form_start', 'recruit_form_submit_start', 'recruit_form_submit_success', 'recruit_form_submit_error', 'recruit_form_response_timeout'
  )
  $inquiryEvents += $usedCarSplitEvents
  $gaInquiryActions = Invoke-JsonApi -Uri $gaBase -Method 'Post' -Headers $gaHeaders -Body @{
    dateRanges = @($gaDateRange)
    dimensions = @(@{ name = 'eventName' }, @{ name = 'pagePathPlusQueryString' })
    metrics = @(@{ name = 'eventCount' })
    dimensionFilter = @{ filter = @{ fieldName = 'eventName'; inListFilter = @{ values = $inquiryEvents } } }
    orderBys = @(@{ metric = @{ metricName = 'eventCount' }; desc = $true })
    limit = 50
  }

  if ($gaAuth.Mode -eq 'authorized_user') {
    $issues.Add('GA4 is using authorized_user credentials from the local credential file.')
  }
}
catch {
  $issues.Add(("GA4: {0}" -f $_.Exception.Message))
}

try {
  if ($gaHeaders) {
    $gaAiJourneys = Invoke-JsonApi -Uri $gaBase -Method 'Post' -Headers $gaHeaders -Body @{
      dateRanges = @($gaDateRange)
      dimensions = @(@{ name = 'date' }, @{ name = 'sessionSourceMedium' }, @{ name = 'landingPage' })
      metrics = @(@{ name = 'sessions' }, @{ name = 'screenPageViews' })
      dimensionFilter = @{ filter = @{ fieldName = 'sessionSourceMedium'; stringFilter = @{ matchType = 'FULL_REGEXP'; value = $aiSourcePattern; caseSensitive = $false } } }
      orderBys = @(@{ dimension = @{ dimensionName = 'date' }; desc = $true })
      limit = 1000
    }
  }
}
catch {
  $issues.Add(("GA4 AI acquisition: {0}" -f $_.Exception.Message))
}

try {
  if ($gaHeaders) {
    $gaAiActions = Invoke-JsonApi -Uri $gaBase -Method 'Post' -Headers $gaHeaders -Body @{
      dateRanges = @($gaDateRange)
      dimensions = @(@{ name = 'sessionSourceMedium' }, @{ name = 'eventName' }, @{ name = 'pagePath' })
      metrics = @(@{ name = 'eventCount' })
      dimensionFilter = @{ andGroup = @{ expressions = @(
        @{ filter = @{ fieldName = 'sessionSourceMedium'; stringFilter = @{ matchType = 'FULL_REGEXP'; value = $aiSourcePattern; caseSensitive = $false } } },
        @{ filter = @{ fieldName = 'eventName'; inListFilter = @{ values = @('phone_dial', 'directions_click', 'goo_net_click', 'new_car_consultation_click', 'indeed_apply_click', 'recruit_form_submit_success') } } }
      ) } }
      orderBys = @(@{ metric = @{ metricName = 'eventCount' }; desc = $true })
      limit = 1000
    }
  }
}
catch {
  $issues.Add(("GA4 AI-attributed actions: {0}" -f $_.Exception.Message))
}

try {
  if ($gaHeaders) {
    $gaPurchaseJourneys = Invoke-JsonApi -Uri $gaBase -Method 'Post' -Headers $gaHeaders -Body @{
      dateRanges = @($gaDateRange)
      dimensions = @(@{ name = 'eventName' }, @{ name = 'newVsReturning' }, @{ name = 'sessionSourceMedium' }, @{ name = 'pagePath' })
      metrics = @(@{ name = 'eventCount' }, @{ name = 'totalUsers' }, @{ name = 'sessions' })
      dimensionFilter = @{ filter = @{ fieldName = 'eventName'; inListFilter = @{ values = @('goo_net_click', 'used_car_consultation_click', 'used_car_consultation_view', 'new_car_consultation_click', 'new_car_consultation_view', 'new_car_flow_click', 'new_car_guide_click', 'new_car_service_click') + $usedCarSplitEvents } } }
      orderBys = @(@{ metric = @{ metricName = 'eventCount' }; desc = $true })
      limit = 1000
    }
  }
}
catch {
  $issues.Add(("GA4 purchase journeys: {0}" -f $_.Exception.Message))
}

try {
  $crawlerToken = $env:MCC_CRAWLER_REPORT_TOKEN
  $crawlerSecretPath = Join-Path $env:USERPROFILE 'Codex\.codex-secrets\crawler-report.json'
  if (-not $crawlerToken -and (Test-Path -LiteralPath $crawlerSecretPath)) {
    $crawlerToken = (Get-Content -Raw -LiteralPath $crawlerSecretPath | ConvertFrom-Json).token
  }
  if ($crawlerToken) {
    $crawlerReport = Invoke-JsonApi -Uri 'https://yamamoto-mycar.com/.netlify/functions/crawler-report?days=28' -Method 'Get' -Headers @{ Authorization = "Bearer $crawlerToken" }
    $crawlerStatus = "Collected: $($crawlerReport.start) to $($crawlerReport.end) (Asia/Tokyo)."
  }
}
catch {
  $crawlerStatus = 'Collection unavailable; this does not mean zero crawler visits.'
  $issues.Add('Crawler observation report could not be retrieved.')
}

try {
  $searchConsoleAuth = Get-GoogleAccessToken -CredentialPath $ga4ServiceAccount -Scope 'https://www.googleapis.com/auth/webmasters.readonly'
  $searchConsoleHeaders = @{ Authorization = "Bearer $($searchConsoleAuth.AccessToken)" }
  $encodedSiteUrl = [uri]::EscapeDataString($searchConsoleSiteUrl)
  $searchConsoleBase = "https://searchconsole.googleapis.com/webmasters/v3/sites/$encodedSiteUrl"

  # Search Console data is normally delayed by a few days, so avoid incomplete current-day figures.
  if (-not $SearchConsoleEndDate) {
    $SearchConsoleEndDate = (Get-Date).AddDays(-3).ToString('yyyy-MM-dd')
  }
  if (-not $SearchConsoleStartDate) {
    $SearchConsoleStartDate = (Get-Date).AddDays(-9).ToString('yyyy-MM-dd')
  }
  $searchConsoleEndDate = $SearchConsoleEndDate
  $searchConsoleStartDate = $SearchConsoleStartDate
  $searchConsoleDateRange = @{ startDate = $searchConsoleStartDate; endDate = $searchConsoleEndDate; type = 'web'; dataState = 'final' }

  $searchConsoleSummary = Invoke-JsonApi -Uri "$searchConsoleBase/searchAnalytics/query" -Method 'Post' -Headers $searchConsoleHeaders -Body $searchConsoleDateRange
  $searchConsoleQueries = Invoke-JsonApi -Uri "$searchConsoleBase/searchAnalytics/query" -Method 'Post' -Headers $searchConsoleHeaders -Body ($searchConsoleDateRange + @{
    dimensions = @('query')
    rowLimit = $SearchConsoleRowLimit
  })
  $searchConsolePages = Invoke-JsonApi -Uri "$searchConsoleBase/searchAnalytics/query" -Method 'Post' -Headers $searchConsoleHeaders -Body ($searchConsoleDateRange + @{
    dimensions = @('page')
    rowLimit = $SearchConsoleRowLimit
  })
  $searchConsoleSitemaps = Invoke-JsonApi -Uri "$searchConsoleBase/sitemaps" -Method 'Get' -Headers $searchConsoleHeaders -Body $null
}
catch {
  $issues.Add(("Search Console: {0}" -f $_.Exception.Message))
}

try {
  if ($searchConsoleHeaders -and $searchConsoleDateRange) {
    $searchConsolePurchaseQueries = Invoke-JsonApi -Uri "$searchConsoleBase/searchAnalytics/query" -Method 'Post' -Headers $searchConsoleHeaders -Body ($searchConsoleDateRange + @{
      dimensions = @('query', 'page')
      dimensionFilterGroups = @(@{ filters = @(@{ dimension = 'page'; operator = 'contains'; expression = 'used-car' }) })
      rowLimit = $SearchConsoleRowLimit
    })
  }
}
catch {
  $issues.Add(("Search Console used-car query/page pairs: {0}" -f $_.Exception.Message))
}

foreach ($searchType in @('web', 'webMultimodal')) {
  $searchConsoleGenerativeAi[$searchType] = @{}
  foreach ($reportSpec in @(
    @{ Name = 'summary'; Dimensions = @(); Limit = 1 },
    @{ Name = 'pages'; Dimensions = @('page'); Limit = $SearchConsoleRowLimit },
    @{ Name = 'countries'; Dimensions = @('country'); Limit = 250 },
    @{ Name = 'devices'; Dimensions = @('device'); Limit = 3 }
  )) {
    $body = @{
      startDate = $searchConsoleStartDate
      endDate = $searchConsoleEndDate
      type = $searchType
      scope = 'generativeAi'
      dataState = 'final'
      dimensions = $reportSpec.Dimensions
      rowLimit = $reportSpec.Limit
    }
    $result = @{ status = 'not_requested'; request = $body; response = $null; error = $null }
    $searchConsoleGenerativeAi[$searchType][$reportSpec.Name] = $result
    if (-not ($searchConsoleHeaders -and $searchConsoleDateRange)) {
      $result.error = 'Search Console authentication or date range unavailable.'
      continue
    }
    try {
      $result.response = Invoke-JsonApi -Uri "$searchConsoleBase/searchAnalytics/query" -Method 'Post' -Headers $searchConsoleHeaders -Body $body
      $result.status = if ($result.response.rows) { 'ok' } else { 'empty' }
    }
    catch {
      $result.status = 'error'
      $result.error = $_.Exception.Message
      $issues.Add(("Search Console generative AI ({0}/{1}): {2}" -f $searchType, $reportSpec.Name, $result.error))
    }
  }
}

try {
  $clarityBase = 'https://www.clarity.ms/export-data/api/v1/project-live-insights'
  $clarityRequests = @(
    @{ Name = 'clarity-channel'; Dimension1 = 'Channel' },
    @{ Name = 'clarity-url'; Dimension1 = 'URL' },
    @{ Name = 'clarity-device'; Dimension1 = 'Device' }
  )
  $clarityResults = @{}
  foreach ($request in $clarityRequests) {
    $uriBuilder = [System.UriBuilder]::new($clarityBase)
    $uriBuilder.Query = ('numOfDays=3&dimension1={0}' -f [uri]::EscapeDataString($request.Dimension1))
    $clarityResults[$request.Name] = Invoke-JsonApi -Uri $uriBuilder.Uri.AbsoluteUri -Method 'Get' -Headers @{ Authorization = "Bearer $clarityToken" }
  }
}
catch {
  $issues.Add(("Clarity: {0}" -f $_.Exception.Message))
}

@{
  gaSummary = $gaSummary
  gaChannels = $gaChannels
  gaPages = $gaPages
  gaSources = $gaSources
  gaAiJourneys = $gaAiJourneys
  gaAiActions = $gaAiActions
  crawlerReport = $crawlerReport
  gaEvents = $gaEvents
  gaInquiryActions = $gaInquiryActions
  gaPurchaseJourneys = $gaPurchaseJourneys
  searchConsole = @{
    property = $searchConsoleSiteUrl
    startDate = $searchConsoleStartDate
    endDate = $searchConsoleEndDate
    summary = $searchConsoleSummary
    queries = $searchConsoleQueries
    pages = $searchConsolePages
    purchaseQueries = $searchConsolePurchaseQueries
    sitemaps = $searchConsoleSitemaps
    generativeAi = $searchConsoleGenerativeAi
  }
  clarity = $clarityResults
} | ConvertTo-Json -Depth 30 | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $rawDir 'report-data.json')

$summaryRows = @()
if ($gaSummary.rows -and $gaSummary.rows.Count -gt 0) {
  $summaryRow = $gaSummary.rows[0]
  $summaryRows = @(
    @('Active users', $summaryRow.metricValues[0].value),
    @('Sessions', $summaryRow.metricValues[1].value),
    @('Total users', $summaryRow.metricValues[2].value),
    @('Page views', $summaryRow.metricValues[3].value),
    @('Event count', $summaryRow.metricValues[4].value)
  )
}

$channelRows = @()
if ($gaChannels -and $gaChannels.rows) {
  $channelRows = @($gaChannels.rows | ForEach-Object { ,@($_.dimensionValues[0].value, $_.metricValues[0].value, $_.metricValues[1].value, $_.metricValues[2].value) })
}

$pageRows = @()
if ($gaPages -and $gaPages.rows) {
  $pageRows = @($gaPages.rows | ForEach-Object { ,@($_.dimensionValues[0].value, $_.metricValues[0].value, $_.metricValues[1].value, $_.metricValues[2].value) })
}

$eventRows = @()
if ($gaEvents -and $gaEvents.rows) {
  $eventRows = @($gaEvents.rows | ForEach-Object { ,@($_.dimensionValues[0].value, $_.metricValues[0].value) })
}

$aiReferralRows = @()
if ($gaSources -and $gaSources.rows) {
  $aiReferralRows = @($gaSources.rows | Where-Object {
    $_.dimensionValues[0].value -match $aiSourcePattern
  } | ForEach-Object { ,@($_.dimensionValues[0].value, $_.metricValues[0].value) })
}

$inquiryActionRows = @()
if ($gaInquiryActions -and $gaInquiryActions.rows) {
  $inquiryActionRows = @($gaInquiryActions.rows | ForEach-Object { ,@($_.dimensionValues[0].value, $_.dimensionValues[1].value, $_.metricValues[0].value) })
}

$purchaseJourneyRows = @()
$newCarJourneyRows = @()
if ($gaPurchaseJourneys -and $gaPurchaseJourneys.rows) {
  $purchaseJourneyRows = @($gaPurchaseJourneys.rows | Where-Object { $_.dimensionValues[0].value -in (@('goo_net_click', 'used_car_consultation_click', 'used_car_consultation_view') + $usedCarSplitEvents) } | ForEach-Object {
    ,@($_.dimensionValues[0].value, $_.dimensionValues[1].value, $_.dimensionValues[2].value, $_.dimensionValues[3].value, $_.metricValues[0].value, $_.metricValues[1].value, $_.metricValues[2].value)
  })
  $newCarJourneyRows = @($gaPurchaseJourneys.rows | Where-Object { $_.dimensionValues[0].value -like 'new_car_*' } | ForEach-Object {
    ,@($_.dimensionValues[0].value, $_.dimensionValues[1].value, $_.dimensionValues[2].value, $_.dimensionValues[3].value, $_.metricValues[0].value, $_.metricValues[1].value, $_.metricValues[2].value)
  })
}

$aiJourneyRows = @()
if ($gaAiJourneys -and $gaAiJourneys.rows) {
  $aiJourneyRows = @($gaAiJourneys.rows | ForEach-Object {
    ,@($_.dimensionValues[0].value, $_.dimensionValues[1].value, $_.dimensionValues[2].value, $_.metricValues[0].value, $_.metricValues[1].value)
  })
}

$aiActionRows = @()
if ($gaAiActions -and $gaAiActions.rows) {
  $aiActionRows = @($gaAiActions.rows | ForEach-Object {
    ,@($_.dimensionValues[0].value, $_.dimensionValues[1].value, $_.dimensionValues[2].value, $_.metricValues[0].value)
  })
}
$crawlerRows = @()
if ($crawlerReport -and $crawlerReport.observations) {
  $crawlerRows = @($crawlerReport.observations | Select-Object -First 100 | ForEach-Object {
    ,@($_.date, $_.agent, $_.purpose, $_.path)
  })
}

$searchConsoleSummaryRows = @()
if ($searchConsoleSummary.rows -and $searchConsoleSummary.rows.Count -gt 0) {
  $summary = $searchConsoleSummary.rows[0]
  $searchConsoleSummaryRows = @(
    @('Clicks', $summary.clicks),
    @('Impressions', $summary.impressions),
    @('CTR', ('{0:P2}' -f $summary.ctr)),
    @('Average position', ('{0:N1}' -f $summary.position))
  )
}

$searchConsoleQueryRows = @()
if ($searchConsoleQueries.rows) {
  $searchConsoleQueryRows = @($searchConsoleQueries.rows | Select-Object -First 10 | ForEach-Object { ,@($_.keys[0], $_.clicks, $_.impressions, ('{0:P2}' -f $_.ctr), ('{0:N1}' -f $_.position)) })
}

$searchConsoleOpportunityRows = @()
if ($searchConsoleQueries.rows) {
  $searchConsoleOpportunityRows = @($searchConsoleQueries.rows | Sort-Object impressions -Descending | Select-Object -First 20 | ForEach-Object { ,@($_.keys[0], $_.clicks, $_.impressions, ('{0:P2}' -f $_.ctr), ('{0:N1}' -f $_.position)) })
}

$searchConsolePageRows = @()
if ($searchConsolePages.rows) {
  $searchConsolePageRows = @($searchConsolePages.rows | Select-Object -First 10 | ForEach-Object { ,@($_.keys[0], $_.clicks, $_.impressions, ('{0:P2}' -f $_.ctr), ('{0:N1}' -f $_.position)) })
}

$localQueryRows = @()
if ($searchConsoleQueries.rows) {
  $localQueryRows = @($searchConsoleQueries.rows | Where-Object {
    $_.keys[0] -match '福山|駅家|府中|尾道|三原|笠岡|井原|岡山|広島'
  } | Sort-Object impressions -Descending | Select-Object -First 15 | ForEach-Object {
    ,@($_.keys[0], $_.clicks, $_.impressions, ('{0:P2}' -f $_.ctr), ('{0:N1}' -f $_.position))
  })
}

$servicePageRows = @()
if ($searchConsolePages.rows) {
  $servicePageRows = @($searchConsolePages.rows | Where-Object {
    $_.keys[0] -match 'https://yamamoto-mycar\.com/(used-cars|new-cars|bankin-toso|insurance-repair|repair-maintenance|shaken|maintenance|road-service|business|company-guide|recruit|column/old-car-disposal-cost)/?($|\?)'
  } | Sort-Object impressions -Descending | ForEach-Object {
    ,@($_.keys[0], $_.clicks, $_.impressions, ('{0:P2}' -f $_.ctr), ('{0:N1}' -f $_.position))
  })
}

$purchaseQueryRows = @()
if ($searchConsolePurchaseQueries.rows) {
  $purchaseQueryRows = @($searchConsolePurchaseQueries.rows | Sort-Object impressions -Descending | Select-Object -First 25 | ForEach-Object {
    ,@($_.keys[0], $_.keys[1], $_.clicks, $_.impressions, ('{0:P2}' -f $_.ctr), ('{0:N1}' -f $_.position))
  })
}

$searchConsoleSitemapRows = @()
if ($searchConsoleSitemaps.sitemap) {
  $searchConsoleSitemapRows = @($searchConsoleSitemaps.sitemap | ForEach-Object { ,@($_.path, $_.type, $_.isPending, $_.lastSubmitted, $_.lastDownloaded, $_.errors, $_.warnings) })
}

$lines = New-Object System.Collections.Generic.List[string]
$lines.Add('# Weekly Marketing Report')
$lines.Add('')
$lines.Add(('Generated: {0}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')))
$lines.Add(('GA4 property: {0}' -f $ga4PropertyId))
$lines.Add(('Clarity project: {0}' -f $clarityProjectId))
$lines.Add(('GA4 window: {0} to {1}' -f $StartDate, $EndDate))
$lines.Add(('Search Console property: {0}' -f $searchConsoleSiteUrl))
$lines.Add(('Search Console window: {0} to {1}' -f $searchConsoleStartDate, $searchConsoleEndDate))
$lines.Add('Clarity window: last 72 hours')
$lines.Add('')

Write-Section -Lines $lines -Title 'Overview' -Body (Build-MarkdownTable -Headers @('Metric', 'Value') -Rows $summaryRows)
Write-Section -Lines $lines -Title 'Channel mix' -Body (Build-MarkdownTable -Headers @('Channel', 'Sessions', 'Active users', 'Page views') -Rows $channelRows)
Write-Section -Lines $lines -Title 'Top pages' -Body (Build-MarkdownTable -Headers @('Page', 'Page views', 'Active users', 'Sessions') -Rows $pageRows)
Write-Section -Lines $lines -Title 'Identifiable AI referrals' -Body (Build-MarkdownTable -Headers @('GA4 session source / medium', 'Sessions') -Rows $aiReferralRows)
$lines.Add('Recognizable AI source names/domains or the GA4 ai-assistant medium; AI answers without a click and unidentifiable referrals are not included. Google Search AI features are not isolated by this GA4 medium.')
$lines.Add('These sessions are a subset of the GA4 overview, not additional users. GA4 traffic is not a verified count of humans.')
$lines.Add('Session attribution and llm_referral_visit have different definitions and can differ. Compare the same dates before diagnosing a tracking fault.')
$lines.Add('')
Write-Section -Lines $lines -Title 'AI-referral dates and landing pages' -Body (Build-MarkdownTable -Headers @('Date', 'Source / medium', 'Landing page', 'Sessions', 'Page views') -Rows $aiJourneyRows)
Write-Section -Lines $lines -Title 'AI-attributed site actions' -Body (Build-MarkdownTable -Headers @('Source / medium', 'Action', 'Page', 'Events') -Rows $aiActionRows)
$lines.Add('These are event counts attributed to an identifiable AI-origin session; they are neither unique people, completed inquiries nor confirmed sales. One action can generate more than one event. Missing/failed reports are not zero; see Notes and raw API metadata.')
$lines.Add('Bing AI Performance citations are a separate official webmasters UI metric. No verified public API for this report is used. ChatGPT/Gemini app-wide publisher citation or recommendation totals are not available; use verified referral counts and clearly labeled fixed-prompt samples instead.')
$lines.Add('')
Write-Section -Lines $lines -Title 'Crawler page-day observations (separate from GA4)' -Body (Build-MarkdownTable -Headers @('JST date', 'Declared agent', 'Purpose', 'Page') -Rows $crawlerRows)
$lines.Add($crawlerStatus)
$lines.Add('Collection begins with the September 28, 2026 release; earlier dates are unobserved, not zero. One row per day/agent/page, not request counts or people. Self-declared agents are not IP-verified; fetching does not prove an AI answer cited the page. Tests are excluded. At most 100 rows shown; full observations are in raw JSON.')
$lines.Add('')
Write-Section -Lines $lines -Title 'Tracked events' -Body (Build-MarkdownTable -Headers @('Event', 'Count') -Rows $eventRows)
Write-Section -Lines $lines -Title 'Inquiry actions by page' -Body (Build-MarkdownTable -Headers @('Action', 'Page', 'Count') -Rows $inquiryActionRows)
$lines.Add('directions_click records opening a marked store-map link from the site, not a route request or an actual shop visit. Walk-in visits cannot be attributed to a page from this event alone. Collection begins with the November 9, 2026 release; earlier values are unobserved, not zero.')
$lines.Add('')
$usedCarSteps = [ordered]@{
  used_car_flow_click = '中古車の相談の流れを見る'
  used_car_phone_click = '中古車の電話相談ボタン（PCの番号表示を含む）'
  used_car_phone_dial = '中古車相談からの発信操作（全体の内数）'
  phone_dial = 'サイト全体の発信操作'
  used_car_consultation_click = '旧計測：案内・電話の合算（内訳不明）'
}
$usedCarStepRows = @($usedCarSteps.Keys | ForEach-Object {
  $key = $_
  $match = @($eventRows | Where-Object { $_[0] -eq $key })
  $observed = if ($match.Count) { $match[0][1] } else { '記録なし' }
  if (-not $gaEvents) { $observed = '未取得' }
  ,@($usedCarSteps[$key], $key, $observed)
})
Write-Section -Lines $lines -Title '中古車の案内と電話操作' -Body (Build-MarkdownTable -Headers @('行動', 'GA4 event', '回数') -Rows $usedCarStepRows)
$lines.Add('2026-12-26の公開時点から分離。切替前の合算を電話や案内に振り分けない。PCでの番号表示は発信ではなく、発信操作も通話成立・来店・受注を示さない。中古車の発信操作は全体の電話発信に含まれる。各行は足し合わせない。記録なしは計測前・欠測・未発生を含み、0件とは断定しない。')
$lines.Add('')
Write-Section -Lines $lines -Title 'Used-car actions: new and returning visits' -Body (Build-MarkdownTable -Headers @('Action', 'Visit type', 'Source / medium', 'Page', 'Events', 'Users', 'Sessions') -Rows $purchaseJourneyRows)
$lines.Add('GA4 new/returning describes observed visits, not verified people or business/private buyers. Do not sum users across rows. Views count each marked section once per page load. Legacy combined clicks are not completed inquiries. AI high-intent totals count phone_dial only for these calls, never the overlapping used-car events. Collection failures are listed under Notes.')
$lines.Add('')
Write-Section -Lines $lines -Title 'New-car actions: new and returning visits' -Body (Build-MarkdownTable -Headers @('Action', 'Visit type', 'Source / medium', 'Page', 'Events', 'Users', 'Sessions') -Rows $newCarJourneyRows)
$lines.Add('new_car_consultation_click is phone-link intent; new_car_flow_click is opening the on-page purchase flow; new_car_guide_click is reading the delivery guide; new_car_service_click is opening the new-car service from an article. These events are separate actions, not a session-level sequential funnel or completed inquiries. Do not add generic CTA/phone events to them as extra people. New-car collection starts with the October 4, 2026 follow-up release; earlier values are unobserved, not zero.')
$lines.Add('')
Write-Section -Lines $lines -Title 'Search Console overview' -Body (Build-MarkdownTable -Headers @('Metric', 'Value') -Rows $searchConsoleSummaryRows)
$lines.Add('## Search Console generative AI (Search)')
$lines.Add('')
$lines.Add('AI Overviews and AI Mode performance is included in overall Search Console performance for the corresponding search type, not additional traffic. Text-based AI performance (web) is a subset of the existing overall overview; multimodal AI performance (webMultimodal) belongs to a separate search type, not to that web overview.')
$lines.Add('Same finalized date range as the overview (PT); historical AI data starts May 18, 2026. Query detail and average position are not available for this scope. Discover and non-Search AI products are excluded.')
$lines.Add('Totals are property-level; page rows use page-level aggregation and may not sum to the total. Top 10 pages by reported clicks are shown; all returned rows and request statuses are retained in raw JSON.')
$lines.Add('')
foreach ($searchType in @('web', 'webMultimodal')) {
  $typeLabel = if ($searchType -eq 'web') { 'Web text-based' } else { 'Web multimodal' }
  $lines.Add("### $typeLabel ($searchType)")
  $lines.Add('')
  foreach ($section in @(
    @{ Name = 'summary'; Label = 'Total'; Key = 'Scope'; Limit = 1 },
    @{ Name = 'pages'; Label = 'Top pages'; Key = 'Page'; Limit = 10 },
    @{ Name = 'countries'; Label = 'Countries'; Key = 'Country'; Limit = 250 },
    @{ Name = 'devices'; Label = 'Devices'; Key = 'Device'; Limit = 3 }
  )) {
    $lines.Add(('#### {0}' -f $section.Label))
    $lines.Add('')
    $result = $searchConsoleGenerativeAi[$searchType][$section.Name]
    switch ($result.status) {
      'ok' {
        $rows = @($result.response.rows | Select-Object -First $section.Limit | ForEach-Object {
          $key = if ($section.Name -eq 'summary') { 'Generative AI' } else { $_.keys[0] }
          ,@($key, $_.clicks, $_.impressions, ('{0:P2}' -f $_.ctr))
        })
        $lines.Add((Build-MarkdownTable -Headers @($section.Key, 'Clicks', 'Impressions', 'CTR') -Rows $rows))
      }
      'empty' { $lines.Add('Request succeeded; no rows returned (not a retrieval failure).') }
      'error' { $lines.Add('Retrieval failed; metrics unavailable, not zero. See Notes.') }
      default { $lines.Add('Not requested; authentication or date range unavailable. See Notes.') }
    }
    $lines.Add('')
  }
}
Write-Section -Lines $lines -Title 'Search Console top queries' -Body (Build-MarkdownTable -Headers @('Query', 'Clicks', 'Impressions', 'CTR', 'Average position') -Rows $searchConsoleQueryRows)
Write-Section -Lines $lines -Title 'Search Console high-impression queries' -Body (Build-MarkdownTable -Headers @('Query', 'Clicks', 'Impressions', 'CTR', 'Average position') -Rows $searchConsoleOpportunityRows)
Write-Section -Lines $lines -Title 'Search Console top pages' -Body (Build-MarkdownTable -Headers @('Page', 'Clicks', 'Impressions', 'CTR', 'Average position') -Rows $searchConsolePageRows)
Write-Section -Lines $lines -Title 'Used-car search queries and landing pages' -Body (Build-MarkdownTable -Headers @('Query', 'Page', 'Clicks', 'Impressions', 'CTR', 'Average position') -Rows $purchaseQueryRows)
$lines.Add('Top 25 reported query/page pairs by impressions; all returned pairs are retained in raw JSON. Search Console omits some queries, so these are not complete totals. Different landing pages do not by themselves prove competition between articles. Low CTR at a low position is not evidence that the snippet alone is the problem. Collection failures are listed under Notes, not treated as zero demand.')
$lines.Add('')
Write-Section -Lines $lines -Title 'Queries mentioning the service area' -Body (Build-MarkdownTable -Headers @('Query', 'Clicks', 'Impressions', 'CTR', 'Average position') -Rows $localQueryRows)
$lines.Add('This is a query sample, not all local searches; people often omit the place name.')
$lines.Add('')
Write-Section -Lines $lines -Title 'Search intents across sales, service and recruitment' -Body (Build-MarkdownTable -Headers @('Intent', 'Matching reported queries', 'Clicks', 'Impressions', 'CTR', 'Weighted position') -Rows @(Get-SearchIntentRows -Rows @($searchConsoleQueries.rows)))
$lines.Add('Intent groups overlap; do not sum group rows. A dash means no returned matching query, not zero search demand. Query data omits anonymized searches. Site-operator queries are excluded. These are search observations, not AI recommendation or inquiry counts.')
$lines.Add('')
Write-Section -Lines $lines -Title 'Service, disposal and recruitment pages in web search' -Body (Build-MarkdownTable -Headers @('Page', 'Clicks', 'Impressions', 'CTR', 'Average position') -Rows $servicePageRows)
Write-Section -Lines $lines -Title 'Search Console sitemaps' -Body (Build-MarkdownTable -Headers @('Sitemap', 'Type', 'Pending', 'Submitted', 'Downloaded', 'Errors', 'Warnings') -Rows $searchConsoleSitemapRows)

foreach ($entry in @('clarity-channel', 'clarity-url', 'clarity-device')) {
  $response = $clarityResults[$entry]
  $prettyName = switch ($entry) {
    'clarity-channel' { 'Clarity Channel' }
    'clarity-url' { 'Clarity URL' }
    'clarity-device' { 'Clarity Device' }
  }
  $lines.Add("## $prettyName")
  $lines.Add('')
  $lines.Add(('Request: numOfDays=3, dimension1={0}' -f ($prettyName -replace '^Clarity ', '')))
  $lines.Add('')
  $metricSections = Get-ClarityMetricSections -Response $response -Limit 3
  if ($metricSections.Count -eq 0) {
    $lines.Add('No Clarity rows were returned.')
    $lines.Add('')
    continue
  }

  foreach ($metric in $metricSections) {
    $lines.Add(("### {0}" -f $metric.Name))
    $lines.Add('')
    $formatted = Format-ObjectRows -Items $metric.Rows -Limit 5
    $lines.Add((Build-MarkdownTable -Headers $formatted.Headers -Rows $formatted.Rows))
    $lines.Add('')
  }
}

$lines.Add('## Notes')
$lines.Add('')
$lines.Add('- Clarity Data Export only returns the last 24/48/72 hours. Weekly automation therefore captures a rolling snapshot, not a full seven-day Clarity history.')
$lines.Add('- A separate private Apps Script archives daily source snapshots and normalized Google metrics to the company Drive. Before treating an older period as unavailable, inspect that archive and its failure log. Clarity windows can overlap and must not be summed. See scripts/marketing-archive/README.md; account-specific locations are in the private deployment receipt, not the public site.')
$lines.Add('- Raw JSON is saved under reports/marketing-data for troubleshooting and trend reconstruction.')
$lines.Add('- Query/page details are retained in raw JSON; query totals may differ from page totals because Search Console omits some queries.')
$lines.Add('- Inquiry actions are click/input events, not confirmed phone calls, applications, or sales. Response timeouts are diagnostics, not confirmed submission failures.')
if ($issues.Count -gt 0) {
  $lines.Add('- Issues:')
  foreach ($issue in $issues) {
    $lines.Add(('  - ' + $issue))
  }
}
$lines.Add('')

$report = $lines -join "`n"
Set-Content -Encoding UTF8 -LiteralPath $outputPath -Value $report
Set-Content -Encoding UTF8 -LiteralPath $latestPath -Value $report

Write-Output "Report written to $outputPath"
Write-Output "Latest report written to $latestPath"
Write-Output "Raw data written to $rawDir"

