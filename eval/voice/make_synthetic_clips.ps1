<#
.SYNOPSIS
  Synthetic DE/FR clips for the voice eval (issue #14), spoken by the Windows System.Speech voices.
  Offline: no network, no cloud text-to-speech.

.DESCRIPTION
  Reads eval/voice/utterances.json and writes <clip>_<group>_tts.wav (16 kHz, 16-bit, mono) for every de and fr
  line into -OutDir, which must be outside the repository. Prints the installed voices first and skips a language
  that has no installed voice. Swiss German (gsw) has no synthetic voice and is always skipped: a speaker records it.
  Synthetic clips carry the speaker label "tts", so their numbers stay apart from human recordings in the results.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File eval\voice\make_synthetic_clips.ps1 -OutDir $env:USERPROFILE\voice-clips
  $env:VOICE_CLIPS_DIR = "$env:USERPROFILE\voice-clips"; python eval\voice_score.py --wifi-off
#>
param(
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string]$Utterances = '',
  [ValidateRange(-10, 10)][int]$Rate = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
# Windows PowerShell 5.1 does not set $PSScriptRoot inside parameter defaults.
if (-not $Utterances) { $Utterances = Join-Path $PSScriptRoot 'utterances.json' }

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path.TrimEnd('\')
$out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir).TrimEnd('\')
if ($out -eq $repo -or $out.StartsWith($repo + '\', [StringComparison]::OrdinalIgnoreCase)) {
  Write-Host "OutDir $out is inside the repository. Clips stay outside it: this repository becomes public."
  exit 2
}
if (-not (Test-Path -LiteralPath $out)) { New-Item -ItemType Directory -Path $out | Out-Null }

$data = Get-Content -LiteralPath $Utterances -Raw -Encoding UTF8 | ConvertFrom-Json
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $voices = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo })
  Write-Host 'Installed System.Speech voices:'
  foreach ($v in $voices) { Write-Host ('  {0} ({1})' -f $v.Name, $v.Culture.Name) }
  if ($voices.Count -eq 0) { Write-Host '  (none)' }

  $prefer = @{ de = @('de-CH', 'de-DE', 'de-AT'); fr = @('fr-CH', 'fr-FR', 'fr-CA', 'fr-BE') }
  $chosen = @{}
  foreach ($g in 'de', 'fr') {
    foreach ($c in $prefer[$g]) {
      $match = $voices | Where-Object { $_.Culture.Name -eq $c } | Select-Object -First 1
      if ($match) { $chosen[$g] = $match; break }
    }
    if ($chosen.ContainsKey($g)) {
      Write-Host ('{0}: {1} ({2})' -f $g, $chosen[$g].Name, $chosen[$g].Culture.Name)
    } else {
      $msg = '{0}: skipped, no {1} voice installed for System.Speech. Add one under Settings > Time and language > ' +
             'Speech; voices installed only for the newer Windows speech platform do not show here.'
      Write-Host ($msg -f $g, ($prefer[$g] -join '/'))
    }
  }
  Write-Host 'gsw: skipped, there is no Swiss German synthetic voice; a speaker records these clips.'

  $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,
    [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  $synth.Rate = $Rate
  $written = 0
  foreach ($p in $data.personas) {
    foreach ($g in 'de', 'fr') {
      if (-not $chosen.ContainsKey($g)) { continue }
      $text = $p.utterances.$g.text
      if (-not $text) { continue }
      $file = Join-Path $out ('{0}_{1}_tts.wav' -f $p.clip, $g)
      $synth.SelectVoice($chosen[$g].Name)
      $synth.SetOutputToWaveFile($file, $format)
      $synth.Speak($text)
      $synth.SetOutputToNull()
      $written++
      Write-Host "wrote $file"
    }
  }
} finally {
  $synth.Dispose()
}
Write-Host "$written clips written to $out"
if ($written -eq 0) {
  Write-Host 'No clips written: install a de or fr System.Speech voice, or record the clips yourself.'
  exit 1
}
