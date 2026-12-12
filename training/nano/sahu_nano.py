"""
sahu-nano — a tiny decoder-only Transformer written from scratch (build prompt §9).

No pretrained weights, no model libraries: just PyTorch tensors and nn.Linear.
It exists to learn how a language model works end to end. It will NOT be as
capable as sahu-1 (a fine-tune of Qwen3-4B) — expect fluent-looking but often
meaningless Hindi/English text.

Architecture (per block, pre-norm):
    x = x + Attention(RMSNorm(x))      causal multi-head self-attention with RoPE
    x = x + SwiGLU(RMSNorm(x))         gated MLP
Then a final RMSNorm and an output layer tied to the token embedding.

Default size (NanoConfig()): 6 layers, 6 heads, d_model 384, vocab 16k
→ about 17M parameters.

This file is the single source of truth: the Colab notebook writes it out with
%%writefile (see training/notebooks/src/04_sahu_nano_from_scratch.py), and
training/nano/serve.py imports it.

Self-test (CPU, ~30 s):  python training/nano/sahu_nano.py
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass
from typing import Any

import torch
import torch.nn as nn
import torch.nn.functional as F


@dataclass
class NanoConfig:
    vocab_size: int = 16_000
    n_layer: int = 6
    n_head: int = 6
    d_model: int = 384
    max_seq_len: int = 256
    dropout: float = 0.0
    rope_base: float = 10_000.0
    # SwiGLU hidden size = ffn_mult * d_model, rounded up to a multiple of 64.
    ffn_mult: float = 8 / 3
    # True: PyTorch's fused attention kernel (same maths, faster on GPU).
    # False: the explicit "QK^T / sqrt(d) → mask → softmax → V" version below.
    use_sdpa: bool = True

    @property
    def head_dim(self) -> int:
        return self.d_model // self.n_head

    @property
    def ffn_hidden(self) -> int:
        return math.ceil(self.ffn_mult * self.d_model / 64) * 64

    def __post_init__(self) -> None:
        if self.d_model % self.n_head != 0:
            raise ValueError("d_model must be divisible by n_head")
        if self.head_dim % 2 != 0:
            raise ValueError("head_dim must be even for RoPE")


class RMSNorm(nn.Module):
    """Root-mean-square norm: rescales each vector to unit RMS, then a learned gain. No mean, no bias."""

    def __init__(self, dim: int, eps: float = 1e-6) -> None:
        super().__init__()
        self.eps = eps
        self.weight = nn.Parameter(torch.ones(dim))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # Compute in float32 for stability under fp16 autocast.
        xf = x.float()
        xf = xf * torch.rsqrt(xf.pow(2).mean(dim=-1, keepdim=True) + self.eps)
        return xf.type_as(x) * self.weight


def rope_cache(seq_len: int, head_dim: int, base: float, device: torch.device | None = None) -> tuple[torch.Tensor, torch.Tensor]:
    """cos/sin tables for rotary position embeddings, shape (seq_len, head_dim / 2)."""
    inv_freq = 1.0 / (base ** (torch.arange(0, head_dim, 2, device=device, dtype=torch.float32) / head_dim))
    positions = torch.arange(seq_len, device=device, dtype=torch.float32)
    freqs = torch.outer(positions, inv_freq)
    return freqs.cos(), freqs.sin()


def apply_rope(x: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor) -> torch.Tensor:
    """
    Rotates query/key vectors by an angle that depends on their position, so the
    dot product q·k depends on the *relative* distance between tokens.
    x: (batch, heads, seq, head_dim); cos/sin: (seq, head_dim / 2). "Rotate-half" layout.
    """
    half = x.shape[-1] // 2
    x1, x2 = x[..., :half].float(), x[..., half:].float()
    cos = cos[None, None, :, :]
    sin = sin[None, None, :, :]
    rotated = torch.cat([x1 * cos - x2 * sin, x1 * sin + x2 * cos], dim=-1)
    return rotated.type_as(x)


class CausalSelfAttention(nn.Module):
    def __init__(self, cfg: NanoConfig) -> None:
        super().__init__()
        self.n_head = cfg.n_head
        self.head_dim = cfg.head_dim
        self.use_sdpa = cfg.use_sdpa
        self.dropout = cfg.dropout
        self.qkv = nn.Linear(cfg.d_model, 3 * cfg.d_model, bias=False)
        self.proj = nn.Linear(cfg.d_model, cfg.d_model, bias=False)
        self.resid_drop = nn.Dropout(cfg.dropout)

    def forward(self, x: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor) -> torch.Tensor:
        batch, seq, channels = x.shape
        q, k, v = self.qkv(x).split(channels, dim=2)
        # (batch, seq, channels) → (batch, heads, seq, head_dim)
        q = q.view(batch, seq, self.n_head, self.head_dim).transpose(1, 2)
        k = k.view(batch, seq, self.n_head, self.head_dim).transpose(1, 2)
        v = v.view(batch, seq, self.n_head, self.head_dim).transpose(1, 2)
        q, k = apply_rope(q, cos, sin), apply_rope(k, cos, sin)

        if self.use_sdpa:
            y = F.scaled_dot_product_attention(
                q, k, v, is_causal=True, dropout_p=self.dropout if self.training else 0.0
            )
        else:
            scores = (q @ k.transpose(-2, -1)) / math.sqrt(self.head_dim)
            # Each position may only look at itself and earlier positions.
            causal = torch.ones(seq, seq, dtype=torch.bool, device=x.device).tril()
            scores = scores.masked_fill(~causal, float("-inf"))
            weights = F.softmax(scores.float(), dim=-1).type_as(q)
            weights = F.dropout(weights, p=self.dropout, training=self.training)
            y = weights @ v

        y = y.transpose(1, 2).contiguous().view(batch, seq, channels)
        return self.resid_drop(self.proj(y))


class SwiGLU(nn.Module):
    """Gated MLP: down( silu(gate(x)) * up(x) )."""

    def __init__(self, cfg: NanoConfig) -> None:
        super().__init__()
        self.w_gate = nn.Linear(cfg.d_model, cfg.ffn_hidden, bias=False)
        self.w_up = nn.Linear(cfg.d_model, cfg.ffn_hidden, bias=False)
        self.w_down = nn.Linear(cfg.ffn_hidden, cfg.d_model, bias=False)
        self.drop = nn.Dropout(cfg.dropout)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.drop(self.w_down(F.silu(self.w_gate(x)) * self.w_up(x)))


class Block(nn.Module):
    def __init__(self, cfg: NanoConfig) -> None:
        super().__init__()
        self.attn_norm = RMSNorm(cfg.d_model)
        self.attn = CausalSelfAttention(cfg)
        self.mlp_norm = RMSNorm(cfg.d_model)
        self.mlp = SwiGLU(cfg)

    def forward(self, x: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor) -> torch.Tensor:
        x = x + self.attn(self.attn_norm(x), cos, sin)
        x = x + self.mlp(self.mlp_norm(x))
        return x


class SahuNano(nn.Module):
    def __init__(self, cfg: NanoConfig) -> None:
        super().__init__()
        self.cfg = cfg
        self.tok_emb = nn.Embedding(cfg.vocab_size, cfg.d_model)
        self.drop = nn.Dropout(cfg.dropout)
        self.blocks = nn.ModuleList(Block(cfg) for _ in range(cfg.n_layer))
        self.norm = RMSNorm(cfg.d_model)
        self.lm_head = nn.Linear(cfg.d_model, cfg.vocab_size, bias=False)
        # Weight tying: the output layer reuses the embedding matrix (fewer params, better small models).
        self.lm_head.weight = self.tok_emb.weight

        cos, sin = rope_cache(cfg.max_seq_len, cfg.head_dim, cfg.rope_base)
        self.register_buffer("rope_cos", cos, persistent=False)
        self.register_buffer("rope_sin", sin, persistent=False)

        self.apply(self._init_weights)
        # GPT-2 style: scale down the projections that write into the residual stream.
        for name, p in self.named_parameters():
            if name.endswith("attn.proj.weight") or name.endswith("mlp.w_down.weight"):
                nn.init.normal_(p, mean=0.0, std=0.02 / math.sqrt(2 * cfg.n_layer))

    @staticmethod
    def _init_weights(module: nn.Module) -> None:
        if isinstance(module, (nn.Linear, nn.Embedding)):
            nn.init.normal_(module.weight, mean=0.0, std=0.02)
        if isinstance(module, nn.Linear) and module.bias is not None:
            nn.init.zeros_(module.bias)

    def num_params(self) -> int:
        # parameters() yields the tied embedding/output matrix once.
        return sum(p.numel() for p in self.parameters())

    def forward(self, idx: torch.Tensor, targets: torch.Tensor | None = None) -> tuple[torch.Tensor, torch.Tensor | None]:
        """idx: (batch, seq) token ids. Returns logits (batch, seq, vocab) and the mean cross-entropy if targets are given."""
        _, seq = idx.shape
        if seq > self.cfg.max_seq_len:
            raise ValueError(f"sequence of {seq} tokens is longer than max_seq_len {self.cfg.max_seq_len}")
        x = self.drop(self.tok_emb(idx))
        cos, sin = self.rope_cos[:seq], self.rope_sin[:seq]
        for block in self.blocks:
            x = block(x, cos, sin)
        logits = self.lm_head(self.norm(x))
        loss = None
        if targets is not None:
            loss = F.cross_entropy(logits.float().view(-1, logits.size(-1)), targets.reshape(-1), ignore_index=-100)
        return logits, loss

    @torch.no_grad()
    def generate(
        self,
        idx: torch.Tensor,
        max_new_tokens: int,
        temperature: float = 0.8,
        top_k: int | None = 50,
        eos_id: int | None = None,
    ) -> torch.Tensor:
        """Samples one token at a time. temperature <= 0 → greedy. top_k keeps only the k most likely tokens."""
        for _ in range(max_new_tokens):
            context = idx[:, -self.cfg.max_seq_len :]
            logits, _ = self(context)
            logits = logits[:, -1, :].float()
            if temperature <= 0:
                next_id = logits.argmax(dim=-1, keepdim=True)
            else:
                logits = logits / temperature
                if top_k:
                    kth = torch.topk(logits, min(top_k, logits.size(-1))).values[:, [-1]]
                    logits = logits.masked_fill(logits < kth, float("-inf"))
                probs = F.softmax(logits, dim=-1)
                next_id = torch.multinomial(probs, num_samples=1)
            idx = torch.cat([idx, next_id], dim=1)
            if eos_id is not None and bool((next_id == eos_id).all()):
                break
        return idx

    def configure_optimizer(
        self, lr: float, weight_decay: float = 0.1, betas: tuple[float, float] = (0.9, 0.95), device_type: str = "cpu"
    ) -> torch.optim.Optimizer:
        """AdamW with weight decay on matrices only (not on norms)."""
        decay = [p for p in self.parameters() if p.requires_grad and p.dim() >= 2]
        no_decay = [p for p in self.parameters() if p.requires_grad and p.dim() < 2]
        groups = [{"params": decay, "weight_decay": weight_decay}, {"params": no_decay, "weight_decay": 0.0}]
        extra = {"fused": True} if device_type == "cuda" else {}
        return torch.optim.AdamW(groups, lr=lr, betas=betas, **extra)


def cosine_lr(step: int, max_lr: float, warmup: int, total: int, min_ratio: float = 0.1) -> float:
    """Linear warm-up, then cosine decay down to min_ratio * max_lr."""
    if step < warmup:
        return max_lr * (step + 1) / warmup
    if step >= total:
        return max_lr * min_ratio
    progress = (step - warmup) / max(1, total - warmup)
    return max_lr * (min_ratio + (1 - min_ratio) * 0.5 * (1 + math.cos(math.pi * progress)))


def save_checkpoint(path: str, model: SahuNano, step: int, extra: dict[str, Any] | None = None, optimizer: torch.optim.Optimizer | None = None) -> None:
    payload: dict[str, Any] = {"config": asdict(model.cfg), "model": model.state_dict(), "step": step, **(extra or {})}
    if optimizer is not None:
        payload["optimizer"] = optimizer.state_dict()
    torch.save(payload, path)


def load_model(path: str, device: str = "cpu") -> tuple[SahuNano, dict[str, Any]]:
    """Loads a checkpoint written by save_checkpoint. Returns (model in eval mode, raw checkpoint)."""
    ckpt = torch.load(path, map_location=device, weights_only=False)
    model = SahuNano(NanoConfig(**ckpt["config"]))
    model.load_state_dict(ckpt["model"])
    model.to(device).eval()
    return model, ckpt


def _self_test() -> None:
    """Tiny CPU checks: shapes, causality, both attention paths agree, and the loss goes down."""
    torch.manual_seed(0)
    cfg = NanoConfig(vocab_size=64, n_layer=2, n_head=2, d_model=32, max_seq_len=16)
    model = SahuNano(cfg)

    idx = torch.randint(0, cfg.vocab_size, (2, 12))
    logits, _ = model(idx)
    assert logits.shape == (2, 12, cfg.vocab_size), logits.shape

    # Causality: changing a later token must not change earlier logits.
    idx2 = idx.clone()
    idx2[:, -1] = (idx2[:, -1] + 1) % cfg.vocab_size
    assert torch.allclose(model(idx)[0][:, :-1], model(idx2)[0][:, :-1], atol=1e-5), "future token leaked into the past"

    # The explicit attention and the fused kernel compute the same thing.
    explicit = SahuNano(NanoConfig(**{**asdict(cfg), "use_sdpa": False}))
    explicit.load_state_dict(model.state_dict())
    assert torch.allclose(model(idx)[0], explicit(idx)[0], atol=1e-4), "sdpa and explicit attention disagree"

    # Learning: memorise one short sequence.
    data = torch.randint(0, cfg.vocab_size, (4, 17))
    x, y = data[:, :-1], data[:, 1:]
    opt = model.configure_optimizer(lr=3e-3, weight_decay=0.0)
    first = None
    for step in range(150):
        _, loss = model(x, y)
        assert loss is not None
        if first is None:
            first = loss.item()
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
    assert first is not None and loss.item() < first * 0.5, f"loss did not drop enough: {first:.3f} → {loss.item():.3f}"

    out = model.generate(x[:1, :4], max_new_tokens=5, temperature=0.8, top_k=10)
    assert out.shape == (1, 9)
    assert abs(cosine_lr(0, 1.0, 10, 100) - 0.1) < 1e-9 and abs(cosine_lr(100, 1.0, 10, 100) - 0.1) < 1e-9

    default_params = SahuNano(NanoConfig()).num_params()
    print(f"self-test passed ✅  loss {first:.3f} → {loss.item():.3f} · default model: {default_params / 1e6:.1f}M params")


if __name__ == "__main__":
    _self_test()
