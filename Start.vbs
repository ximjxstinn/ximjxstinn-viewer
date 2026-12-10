' xImJxstinn Viewer starten (ohne schwarzes Konsolenfenster)
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
q = Chr(34)
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir

If sh.Run("cmd /c where node >nul 2>nul", 0, True) <> 0 Then
  MsgBox "Node.js wurde nicht gefunden." & vbCrLf & "Bitte Node.js von nodejs.org installieren und danach nochmal starten.", 48, "xImJxstinn Viewer"
  WScript.Quit
End If

' TikTok-Chat-Modul einmalig installieren
If Not fso.FolderExists(dir & "\node_modules\tiktok-live-connector") Then
  sh.Run "cmd /c title xImJxstinn Viewer - einmalige Einrichtung && echo Richte TikTok-Chat ein (nur beim ersten Mal) ... && npm install --omit=dev --no-audit --no-fund", 1, True
End If

' lokaler Server (beendet sich selbst, wenn das Fenster zu ist)
sh.Run "node " & q & dir & "\server.js" & q, 0, False
WScript.Sleep 900

' eigenes App-Fenster (Edge im App-Modus, eigenes Profil, Ton darf sofort abspielen)
sh.Run "cmd /c " & q & "start " & q & q & " msedge --app=http://localhost:17777 --autoplay-policy=no-user-gesture-required --window-size=1600,900 " & q & "--user-data-dir=" & dir & "\profil" & q & q, 0, False
