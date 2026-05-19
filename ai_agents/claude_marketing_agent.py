"""
Claude-style marketing agent template for Instagram/Facebook lead conversion.

This file does not call external APIs by default. Use it as the business logic
template behind n8n, then connect your Claude API key and approved social/CRM
integrations in production.
"""

from dataclasses import dataclass
from typing import List


@dataclass
class SocialLead:
    source: str
    name: str
    profile: str
    bio: str
    recent_signal: str
    product_interest: str


@dataclass
class LeadDecision:
    lead_name: str
    source: str
    score: int
    temperature: str
    reason: str
    first_message: str
    follow_up: str
    assign_to: str
    approval_required: bool = True


class ClaudeMarketingAgent:
    def score_lead(self, lead: SocialLead) -> LeadDecision:
        text = " ".join([lead.bio, lead.recent_signal, lead.product_interest]).lower()
        score = 40
        if any(word in text for word in ["seller", "shop", "store", "business", "boutique"]):
            score += 25
        if any(word in text for word in ["need", "looking", "want", "supplier", "software", "automation"]):
            score += 25
        if lead.source.lower() in {"instagram", "facebook"}:
            score += 10
        score = min(score, 100)
        temperature = "Hot" if score >= 80 else "Warm" if score >= 60 else "Cold"
        return LeadDecision(
            lead_name=lead.name,
            source=lead.source,
            score=score,
            temperature=temperature,
            reason=self.reason_for_score(lead, temperature),
            first_message=self.first_message(lead),
            follow_up=self.follow_up(lead),
            assign_to="Sales Department" if temperature in {"Hot", "Warm"} else "Marketing Department",
        )

    def reason_for_score(self, lead: SocialLead, temperature: str) -> str:
        return (
            f"{temperature} lead from {lead.source}. Signal: {lead.recent_signal}. "
            f"Interest: {lead.product_interest}."
        )

    def first_message(self, lead: SocialLead) -> str:
        return (
            f"Hi {lead.name}, I saw your {lead.source} profile and your work around "
            f"{lead.product_interest}. We help sellers automate follow-up, support, "
            "billing, and daily reports with AI agents. Would you like a quick demo?"
        )

    def follow_up(self, lead: SocialLead) -> str:
        return (
            f"Hi {lead.name}, just following up. If you are selling online, we can help "
            "you save time with AI automation for leads, orders, support, and reports."
        )

    def run(self, leads: List[SocialLead]) -> List[LeadDecision]:
        return [self.score_lead(lead) for lead in leads]


def demo_leads() -> List[SocialLead]:
    return [
        SocialLead(
            source="Instagram",
            name="Style Bazaar",
            profile="@stylebazaar",
            bio="Online fashion boutique and reseller",
            recent_signal="Commented about needing faster customer replies",
            product_interest="seller automation",
        ),
        SocialLead(
            source="Facebook",
            name="Home Craft Sellers",
            profile="facebook.com/homecraftsellers",
            bio="Handmade products store",
            recent_signal="Posted about managing too many inquiries",
            product_interest="AI support and lead follow-up",
        ),
    ]


if __name__ == "__main__":
    agent = ClaudeMarketingAgent()
    for decision in agent.run(demo_leads()):
        print(f"{decision.lead_name} | {decision.source} | {decision.temperature} | {decision.score}")
        print(decision.reason)
        print(decision.first_message)
        print(f"Assign to: {decision.assign_to}")
        print()
