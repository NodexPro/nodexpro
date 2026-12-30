"""First-run sign-in window. Avoids a standing terminal after install."""

from __future__ import annotations

from . import api


def prompt_login(api_base: str | None = None, organization_id: str | None = None) -> bool:
    try:
        import tkinter as tk
        from tkinter import messagebox
    except ImportError:
        return False

    result = {"ok": False}
    root = tk.Tk()
    root.title("NodexPro Drive")
    root.resizable(False, False)
    pad = {"padx": 10, "pady": 4}

    tk.Label(root, text="NodexPro Drive", font=("Arial", 12, "bold")).grid(row=0, column=0, columnspan=2, **pad)
    tk.Label(root, text="Email / דוא״ל", font=("Arial", 10)).grid(row=1, column=0, sticky="e", **pad)
    email_var = tk.StringVar()
    tk.Entry(root, textvariable=email_var, width=36, font=("Arial", 10)).grid(row=1, column=1, **pad)

    tk.Label(root, text="Password / סיסמה", font=("Arial", 10)).grid(row=2, column=0, sticky="e", **pad)
    password_var = tk.StringVar()
    tk.Entry(root, textvariable=password_var, width=36, show="*", font=("Arial", 10)).grid(row=2, column=1, **pad)

    tk.Label(root, text="API", font=("Arial", 10)).grid(row=3, column=0, sticky="e", **pad)
    api_var = tk.StringVar(value=api_base or api.DEFAULT_API)
    tk.Entry(root, textvariable=api_var, width=36, font=("Arial", 10)).grid(row=3, column=1, **pad)

    def submit() -> None:
        try:
            api.login(email_var.get().strip(), password_var.get(), api_var.get().strip() or api.DEFAULT_API)
            api.bind_organization(organization_id)
            result["ok"] = True
            root.destroy()
        except Exception as exc:
            messagebox.showerror("NodexPro Drive", str(exc))

    tk.Button(root, text="Sign in / כניסה", command=submit, font=("Arial", 10, "bold")).grid(
        row=4, column=0, columnspan=2, pady=10
    )
    root.mainloop()
    return bool(result["ok"])
