"""Deprecated: Dakini call state is synchronized exclusively by outbound webhooks.

No polling worker is started by the application. This module remains as a
compatibility placeholder for older deployment references.
"""

async def run_with_singleton_lock() -> None:
    return None
