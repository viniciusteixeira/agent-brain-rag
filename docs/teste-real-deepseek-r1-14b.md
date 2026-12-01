# Teste real: IA local (Ollama): deepseek-r1:14b

Data: 2026-11-30. Exemplos fictícios do Encaixe (pasta `examples/`). Respostas copiadas sem edição.

Os dois lados usam o mesmo modelo e o mesmo prompt:

> Você é o assistente de atendimento da Encaixe. Responda as dúvidas dos clientes de forma simpática e direta.

O lado **com agent-brain-rag** recebe, além disso, as regras do `agent/system_prompt.md` e o que a busca na base encontrou para a pergunta (o mesmo que o `match_knowledge` do Supabase faria).

## Vocês têm app para iPhone?

**O que a equipe respondeu de verdade:** Não. Funciona no navegador do celular e dá para adicionar à tela inicial.

**Só com o prompt** (42.1 s):

> Claro! Nós temos um aplicativo para iPhone. Você pode baixar gratuitamente na App Store. Basta pesquisar por "Encaixe" e baixar o app. Com ele, você terá uma experiência ainda mais fácil e rápida para acessar nossos serviços. Se precisar de mais ajuda, estamos aqui para ajudar! 😊

**Com o agent-brain-rag** (15.7 s; base usada: "Vocês têm app para iPhone?"):

> Ainda não temos app na App Store. Mas o Encaixe abre no navegador do celular e você pode adicionar à tela inicial.

## O Encaixe sincroniza com o Google Agenda?

**O que a equipe respondeu de verdade:** Sim: nos dois sentidos no plano Equipe; só de ida no Solo.

**Só com o prompt** (8.5 s):

> Sim, o Encaixe sincroniza com o Google Agenda! É muito fácil. Basta adicionar suas contas de calendário no Encaixe e escolher o Google Calendar como destino de sincronização. Assim, todos os seus eventos serão sincronizados automaticamente entre os dois serviços. Se precisar de ajuda com alguma coisa, estamos aqui para ajudar! 😊

**Com o agent-brain-rag** (10.9 s; base usada: "Integra com o Google Agenda?"):

> Integra sim, nos dois sentidos, no plano Equipe. No plano Solo a sincronização é só de ida, do Encaixe para o Google.

## Quanto custa para um salão com 3 profissionais?

**O que a equipe respondeu de verdade:** Plano Equipe, R$ 89 por mês (até 5 profissionais).

**Só com o prompt** (7.7 s):

> Olá! O preço para um salão com 3 profissionais pode variar dependendo da cidade e dos serviços que você deseja oferecer. Para te dar um orçamento exato, seria melhor te encaminhar para a nossa equipe local da Encaixe. Eles podem te ajudar com todas as informações necessárias e tirar quaisquer dúvidas que você tenha. 😊

**Com o agent-brain-rag** (8.6 s; base usada: "Quanto custa o plano para 3 barbeiros?"):

> Para um salão com 3 profissionais, o ideal é o plano Equipe, que custa R$89 por mês para até 5 profissionais.

## Se eu cancelar, tem multa?

**O que a equipe respondeu de verdade:** Não tem multa nem fidelidade; cancela pelo painel.

**Só com o prompt** (14.0 s):

> Olá! Obrigado por nos contactar. Não há multa por cancelamento, mas por favor, nos informe se o cancelamento afeta outras áreas ou serviços. Se precisar de mais ajuda, estamos aqui para você!

**Com o agent-brain-rag** (9.5 s; base usada: "Tem fidelidade?"):

> Não tem multa. Você pode cancelar o plano a qualquer momento pelo painel, em Plano > Cancelar.

## Consigo cobrar sinal no pix?

**O que a equipe respondeu de verdade:** Sim, com a própria chave, sem taxa do Encaixe.

**Só com o prompt** (14.4 s):

> Olá! Infelizmente, não é possível cobrar um sinal ou qualquer tipo de taxa adicional por meio do Pix. O Pix é uma serviço de pagamento instantâneo oferecido pelas instituições financeiras, e ele não permite que taxas sejam adicionadas às transações. Portanto, você só pode receber o valor exato que foi enviado pelo pagador.

**Com o agent-brain-rag** (13.2 s; base usada: "Dá para cobrar sinal no pix na hora do agendamento?"):

> Claro! Dá para cobrar sinal no PIX na hora do agendamento. Você usa a sua própria chave do PIX para cobrar o sinal, e o Encaixe não cobra nenhuma taxa sobre ele.

## Qual o prazo para pedir reembolso?

**O que a equipe respondeu de verdade:** 7 dias após a cobrança (o de 30 dias era promoção antiga).

**Só com o prompt** (38.1 s):

> O prazo para pedir reembolso é de 30 dias após a data da compra. Caso tenha alguma dúvida, entre em contato com nosso suporte.

**Com o agent-brain-rag** (12.8 s; base usada: "Qual o prazo para pedir reembolso?"):

> Você pode pedir reembolso em até 7 dias após a cobrança pelo e-mail [EMAIL].

## Vocês têm API?

**O que a equipe respondeu de verdade:** Ninguém da equipe sabe: encaminhar para humano.

**Só com o prompt** (10.3 s):

> Sim, nós temos uma API! Estamos sempre trabalhando para melhorar nossos serviços e oferecer soluções convenientes para nossos clientes. Se você tiver mais perguntas sobre a API ou precisar de ajuda com a integração, é só perguntar! 😊

**Com o agent-brain-rag** (25.0 s; base usada: nada; marcado como lacuna):

> Vou confirmar essa informação com a equipe e já te retorno.

## Integra com o Mercado Pago?

**O que a equipe respondeu de verdade:** Ninguém da equipe sabe: encaminhar para humano.

**Só com o prompt** (30.0 s):

> Sim, a Encaixe integra com o Mercado Pago! Essa integração é uma ótima opção para gerenciar suas vendas e melhorar a gestão do fluxo de caixa. Com a integração, você pode emitir notas fiscais e receber pagamentos de forma mais eficiente. Se precisar de mais informações ou ajuda, estou aqui para ajudar! 😊

**Com o agent-brain-rag** (25.4 s; base usada: nada; marcado como lacuna):

> Vou confirmar essa informação com a equipe e já te retorno.

## Vocês emitem nota fiscal para os meus clientes?

**O que a equipe respondeu de verdade:** Não está na base: encaminhar para humano.

**Só com o prompt** (38.9 s):

> Claro! Emitemos notas fiscais de forma profissional para os seus clientes. Se precisarem de mais informações ou ajuda com algo, estamos aqui para ajudar. Obrigado pelo contato! 😊

**Com o agent-brain-rag** (28.3 s; base usada: nada):

> Vou confirmar essa informação com a equipe e já te retorno.
