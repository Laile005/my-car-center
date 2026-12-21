function Get-SearchIntentRows {
  param([object[]]$Rows)

  if (-not $Rows -or $Rows.Count -eq 0) { return }
  # A query can express more than one intent; these rows must not be summed together.
  $groups = [ordered]@{
    '指名' = '山本マイカー|やまもとマイカー|yamamoto.?mycar'
    '新車' = '新車|新古車|納期|未使用車'
    '中古車・仕入れ' = '中古車|オークション|車.{0,6}探して|車.{0,6}仕入|注文販売'
    '板金・塗装' = '板金|鈑金|塗装|へこみ|凹み|キズ|傷|バンパー'
    '修理・整備' = '修理|整備|故障|異音|警告灯|ブレーキ|エンジン.{0,5}かから'
    '車検・点検' = '車検|法定点検|12か月点検|定期点検'
    '事故・保険修理' = '事故|保険修理|車両保険|保険.{0,8}修理|共済.{0,8}修理'
    '保険・共済連絡先' = '共済|任意保険|自動車保険|事故受付|保険.{0,6}窓口'
    'レッカー・救援' = 'レッカー|ロードサービス|バッテリー上がり|パンク|搬送'
    '廃車・売却' = '廃車|買取|下取|手放|処分|スクラップ'
    '消耗品・用品' = 'オイル|タイヤ|バッテリー|ドラレコ|ドライブレコーダー|ナビ取付|ETC'
    '法人・業者' = '法人|業者|社用車|営業車|販売前|納車前'
    '採用・転職' = '求人|採用|転職|整備士|板金工|塗装工|未経験|職場見学'
    '地域・来店' = '福山|駅家|府中|尾道|三原|笠岡|井原|岡山|広島|近く|営業時間'
  }
  $queries = @($Rows | Where-Object { $_.keys.Count -ge 1 -and $_.keys[0] -notmatch 'site:' })
  foreach ($group in $groups.GetEnumerator()) {
    $matching = @($queries | Where-Object { $_.keys[0] -match $group.Value })
    if ($matching.Count -eq 0) {
      ,@($group.Key, 0, '-', '-', '-', '-')
      continue
    }
    $clicks = ($matching | Measure-Object -Property clicks -Sum).Sum
    $impressions = ($matching | Measure-Object -Property impressions -Sum).Sum
    $weightedPosition = ($matching | ForEach-Object { [double]$_.position * [double]$_.impressions } | Measure-Object -Sum).Sum
    $ctr = if ($impressions -gt 0) { '{0:P2}' -f ($clicks / $impressions) } else { '-' }
    $position = if ($impressions -gt 0) { '{0:N1}' -f ($weightedPosition / $impressions) } else { '-' }
    ,@($group.Key, $matching.Count, $clicks, $impressions, $ctr, $position)
  }
}
