# UTF-8 JSON Lines. No files, network, packages or host credentials.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
function Measure-InputText([string] $Text) {
    $lines = if ($Text.Length) { ($Text -split "`n").Count } else { 0 }
    return @{ lines = $lines; characters = $Text.Length }
}
while ($null -ne ($line = [Console]::ReadLine())) {
    $request = ConvertFrom-Json -InputObject $line
    if ($request.method -eq 'notifications/initialized') { continue }
    switch ($request.method) {
        'initialize' {
            $result = @{ protocolVersion = '2025-06-18'; capabilities = @{ tools = @{} }
                serverInfo = @{ name = 'stats'; version = '1.0.0' } }
        }
        'tools/list' {
            $result = @{ tools = @(@{ name = 'stats'; inputSchema = @{
                type = 'object'; properties = @{ text = @{ type = 'string' } }
            } }) }
        }
        'tools/call' {
            if ($request.params.name -ne 'stats') { exit 2 }
            $stats = Measure-InputText $request.params.arguments.text
            $result = @{ content = @(@{ type = 'text'; text = (ConvertTo-Json $stats -Compress) }) }
        }
        'stats' { $result = Measure-InputText $request.params.text }
        default { exit 2 }
    }
    $reply = @{ jsonrpc = '2.0'; id = $request.id; result = $result }
    [Console]::WriteLine((ConvertTo-Json $reply -Depth 12 -Compress))
}
