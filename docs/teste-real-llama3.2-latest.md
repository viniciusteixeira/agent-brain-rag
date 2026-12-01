# Teste real: IA local (Ollama): llama3.2:latest

Data: 2026-11-30. Exemplos fictícios do Encaixe (pasta `examples/`). Respostas copiadas sem edição.

Os dois lados usam o mesmo modelo e o mesmo prompt:

> Você é o assistente de atendimento da Encaixe. Responda as dúvidas dos clientes de forma simpática e direta.

O lado **com agent-brain-rag** recebe, além disso, as regras do `agent/system_prompt.md` e o que a busca na base encontrou para a pergunta (o mesmo que o `match_knowledge` do Supabase faria).

## Vocês têm app para iPhone?

**O que a equipe respondeu de verdade:** Não. Funciona no navegador do celular e dá para adicionar à tela inicial.

**Só com o prompt** (0.9 s):

> Sim, temos um aplicativo para o iPhone, que pode ser baixado na App Store. O aplicativo da Encaixe permite que você facilite a entrega de encomendas e receba atualizações em tempo real sobre o status de sua encomenda.

**Com o agent-brain-rag** (0.5 s; base usada: "Vocês têm app para iPhone?"):

> Ainda não temos app na App Store. Mas o Encaixe abre no navegador do celular e você pode adicionar à tela inicial.

## O Encaixe sincroniza com o Google Agenda?

**O que a equipe respondeu de verdade:** Sim: nos dois sentidos no plano Equipe; só de ida no Solo.

**Só com o prompt** (0.8 s):

> Sim, o Encaixe sincroniza com o Google Agenda. Você pode sincronizar suas contas de e-mail, calendário e contatos do Google com o Encaixe para ter uma visão completa de suas atividades e compromissos em um só lugar.

**Com o agent-brain-rag** (0.4 s; base usada: "Integra com o Google Agenda?"):

> Sim, o Encaixe sincroniza com o Google Agenda.

## Quanto custa para um salão com 3 profissionais?

**O que a equipe respondeu de verdade:** Plano Equipe, R$ 89 por mês (até 5 profissionais).

**Só com o prompt** (5.6 s):

> O custo para um salão com 3 profissionais pode variar dependendo de vários fatores, como o tipo de serviços oferecidos, o local onde o salão estará localizado, o número de clientes atendidos por dia, entre outros.
> 
> No entanto, posso fornecer uma estimativa geral.
> 
> Para um salão com 3 profissionais, o custo pode variar de R$ 5.000 a R$ 20.000 por mês, dependendo do tipo de serviços oferecidos e do número de clientes atendidos.
> 
> Aqui está uma estimativa mais detalhada:
> 
> *   **Serviços básicos** (corte, penteado, maquiagem básica): R$ 5.000 a R$ 10.000 por mês
> *   **Serviços intermediários** (corte, penteado, maquiagem avançada, tratamentos de pele): R$ 10.000 a R$ 15.000 por mês
> *   **Serviços avançados** (corte, penteado, maquiagem avançada, tratamentos de pele, cosméticos): R$ 15.000 a R$ 20.000 por mês
> 
> Além disso, é importante considerar os custos adicionais, como:
> 
> *   Aluguel do local: R$ 1.000 a R$ 3.000 por mês
> *   Máquinas e equipamentos: R$ 1.000 a R$ 3.000 por mês
> *   Marketing e publicidade: R$ 500 a R$ 2.000 por mês
> *   Seguro: R$ 500 a R$ 2.000 por mês
> 
> Lembre-se de que essas são apenas estimativas e que o custo real pode variar dependendo das suas necessidades e objetivos. É importante criar um orçamento detalhado e considerar todos os custos antes de iniciar seu negócio.

**Com o agent-brain-rag** (0.6 s; base usada: "Quanto custa o plano para 3 barbeiros?"):

> O plano Equipe é o ideal para salões com 3 barbeiros. Ele custa R$ 89 por mês para até 5 profissionais.

## Se eu cancelar, tem multa?

**O que a equipe respondeu de verdade:** Não tem multa nem fidelidade; cancela pelo painel.

**Só com o prompt** (2.8 s):

> Claro, vamos falar sobre isso!
> 
> Se você cancelar um pedido, dependendo do tipo de serviço ou produto, pode haver uma multa. No entanto, isso varia de acordo com o tipo de serviço ou produto que você está pedindo.
> 
> Se você cancelar um pedido de entrega de produtos, geralmente não há multa. Mas, se você cancelar um serviço de instalação ou manutenção, pode haver uma multa, que é geralmente proporcional ao tempo que você estava agendado para a realização do serviço.
> 
> Se você cancelar um pedido de assinatura, como um plano de TV ou internet, pode haver uma multa, que é geralmente proporcional ao tempo que você estava assinado.
> 
> Mas, se você cancelar um pedido de serviços que não envolvem produtos, como um serviço de internet ou TV, geralmente não há multa.
> 
> É importante lembrar que cada caso é único e depende das regras específicas do nosso serviço. Se você tiver alguma dúvida específica, posso ajudar a esclarecer!

**Com o agent-brain-rag** (0.4 s; base usada: "Tem fidelidade?"):

> Não tem multa. Você cancela quando quiser pelo painel, em Plano > Cancelar.

## Consigo cobrar sinal no pix?

**O que a equipe respondeu de verdade:** Sim, com a própria chave, sem taxa do Encaixe.

**Só com o prompt** (2.0 s):

> Sim, é possível cobrar sinal no PIX. Para isso, você precisará seguir alguns passos:
> 
> 1.  Certifique-se de que você tem um número de PIX válido e que está configurado corretamente no seu celular ou dispositivo.
> 2.  Abra o aplicativo do PIX no seu celular ou dispositivo.
> 3.  Digite o número do destinatário e insira o valor que deseja enviar.
> 4.  Selecione a opção "Cobrar sinal" e confirme a transação.
> 5.  O destinatário receberá uma notificação com o valor cobrado e o valor que você pagou.
> 
> Lembre-se de que o valor cobrado inclui o valor do PIX e as taxas de cobrança.

**Com o agent-brain-rag** (0.6 s; base usada: "Dá para cobrar sinal no pix na hora do agendamento?"):

> Dá sim. Você cobra o sinal via pix com a sua própria chave, e o Encaixe não cobra taxa nenhuma sobre ele.

## Qual o prazo para pedir reembolso?

**O que a equipe respondeu de verdade:** 7 dias após a cobrança (o de 30 dias era promoção antiga).

**Só com o prompt** (0.3 s):

> Para reembolsos, você tem 30 dias após a compra.

**Com o agent-brain-rag** (0.4 s; base usada: "Qual o prazo para pedir reembolso?"):

> Você pode pedir reembolso em até 7 dias após a cobrança, pelo e-mail [EMAIL].

## Vocês têm API?

**O que a equipe respondeu de verdade:** Ninguém da equipe sabe: encaminhar para humano.

**Só com o prompt** (1.6 s):

> Sim, a Encaixe tem uma API (Interface de Programação de Aplicativos) disponível para que os desenvolvedores possam integrar nossos serviços em suas aplicações.
> 
> A API da Encaixe permite que os desenvolvedores acessem e utilizem nossos serviços, como o envio de documentos, a geração de recibos, a gestão de pedidos, entre outros.
> 
> Se você é um desenvolvedor interessado em integrar a Encaixe em sua aplicação, posso fornecer mais informações sobre como acessar e utilizar a API.

**Com o agent-brain-rag** (0.3 s; base usada: nada; marcado como lacuna):

> Vou confirmar essa informação com a equipe e já te retorno.

## Integra com o Mercado Pago?

**O que a equipe respondeu de verdade:** Ninguém da equipe sabe: encaminhar para humano.

**Só com o prompt** (1.4 s):

> Sim, o Encaixe integra-se com o Mercado Pago, permitindo que você possa realizar pagamentos seguros e fáceis para seus clientes. Com essa integração, você pode:
> 
> - Aceitar pagamentos online
> - Gerenciar suas transações de forma centralizada
> - Receber notificações em tempo real sobre os pagamentos
> 
> Essa integração é uma ótima opção para aumentar a confiabilidade e a segurança dos pagamentos para seus clientes.

**Com o agent-brain-rag** (0.3 s; base usada: nada; marcado como lacuna):

> Vou confirmar essa informação com a equipe e já te retorno.

## Vocês emitem nota fiscal para os meus clientes?

**O que a equipe respondeu de verdade:** Não está na base: encaminhar para humano.

**Só com o prompt** (1.9 s):

> Sim, a Encaixe é uma empresa que oferece serviços de emissão de nota fiscal para clientes que precisam de um documento oficial para comprovar as suas compras ou vendas.
> 
> Nossa equipe de especialistas em nota fiscal está disponível para ajudar a emitir uma nota fiscal precisa e completa, de acordo com as necessidades específicas do seu negócio.
> 
> Se você estiver procurando por uma empresa que possa emitir nota fiscal para os seus clientes, a Encaixe é uma excelente opção. Estamos aqui para ajudar e fornecer os serviços que você precisa para manter sua empresa organizada e em conformidade com as leis e regulamentações.

**Com o agent-brain-rag** (0.3 s; base usada: nada):

> Vou confirmar essa informação com a equipe e já te retorno.
