"""Dakini AI Module: Copilot Chat, Prompt Engineering & Sales Call Transcript Analysis."""
from backend.app.ai.transcript_analysis import analyze_call_transcript, parse_transcript_analysis
from backend.app.ai.prompts import COPILOT_SYSTEM_PROMPT, TRANSCRIPT_ANALYSIS_SYSTEM_PROMPT
from backend.app.ai.router import router as ai_router

__all__ = [
    "analyze_call_transcript",
    "parse_transcript_analysis",
    "COPILOT_SYSTEM_PROMPT",
    "TRANSCRIPT_ANALYSIS_SYSTEM_PROMPT",
    "ai_router",
]

