' Lanza actualizar.cmd sin abrir ninguna ventana (lo usa la tarea programada).
Set fso = CreateObject("Scripting.FileSystemObject")
raiz = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
CreateObject("WScript.Shell").Run "cmd /c """ & raiz & "\actualizar.cmd""", 0, True
