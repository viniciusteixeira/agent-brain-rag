# Post do LinkedIn

Anexar: `carrossel.pdf` (vira carrossel no LinkedIn, como "documento") ou as imagens `slide-01.png` a `slide-06.png`.
Título do documento: "Seu agente inventa porque não conhece sua empresa"

---

Perguntei para um agente de IA: "Vocês têm app para iPhone?"

Ele respondeu: "Sim, temos um aplicativo para o iPhone, que pode ser baixado na App Store."

Não existe app nenhum.

Fiz um teste com o suporte de um app de agenda (fictício). Mesmo modelo, mesmo prompt, 9 perguntas que clientes fazem de verdade. Só mudei uma coisa: a base de conhecimento.

Só com o prompt, ele inventou 6 de 9:
❌ app para iPhone
❌ preço ("de R$ 5.000 a R$ 20.000 por mês")
❌ prazo de reembolso
❌ API
❌ integração com Mercado Pago
❌ emissão de nota fiscal

Com a base montada a partir das conversas do suporte: 9 de 9 certas ou encaminhadas para humano. Quando ninguém da equipe sabia a resposta, ele disse "vou confirmar com a equipe" em vez de inventar.

Repeti com um modelo 4x maior (deepseek-r1 14B). Mesmo placar.

O problema não é o modelo. É que o agente não sabe o que a sua equipe sabe: planos, regras, exceções e, principalmente, o que o seu produto não faz. Isso está no WhatsApp, no e-mail e no Slack do suporte, não no prompt.

Por isso estou construindo o agent-brain-rag, open source e gratuito:
→ lê o histórico de WhatsApp, e-mail e Slack
→ tira CPF, telefone e nomes antes de qualquer IA
→ mostra onde a equipe respondeu diferente e o que ninguém sabe responder
→ você revisa e testa lado a lado, com e sem a base
→ sai um pack pronto para Lovable, v0/Vercel e Supabase

Roda no seu computador. Em 2 minutos você vê o teste com o exemplo; depois é só arrastar as suas conversas.

(Empresa e conversas fictícias; as respostas dos modelos são reais e estão completas, sem edição, no repositório.)

Link no primeiro comentário. Se você monta agentes no Lovable, v0, Bolt ou n8n e quer testar com os seus exports, me chama.

#IA #AgentesDeIA #VibeCoding #Lovable #Vercel #OpenSource

---

## Primeiro comentário

Site: (cole aqui o endereço do GitHub Pages, ex.: https://SEU-USUARIO.github.io/agent-brain-rag/)
Código e respostas completas do teste: (cole aqui o link do repositório)

Antes de postar: gere a página com o endereço do site para a prévia do link aparecer com a capa:
`SITE_URL=https://SEU-USUARIO.github.io/agent-brain-rag npm run docs:imagens` e faça o commit de `docs/`.
