# Queizy: o mapa para a fluência

Plano definitivo para transformar o app de uma caixa de ferramentas em um guia completo, passo a passo, até a fluência.

Versão 1, 10/12/2026. Documento para análise e aprovação do Felipe. Nada aqui foi implementado além do balão "Comece por aqui" (branch `feat/comece-aqui`, ainda sem merge).

---

## 1. O problema

Hoje o app tem muitas funções boas, mas elas ficam soltas. O aluno precisa decidir sozinho o que fazer, em que ordem e por quê.

**O que confirma isso:**

- **Tela inicial cheia.** Um aluno novo vê, antes da trilha, o topo (sequência, XP e dias de teste), a saudação, o cartão do nível, a linha da Família Queizy, o convite da ligação, o aviso de "amanhã tem mais" e a revisão de vocabulário. A Bruna resumiu: "muita informação".
- **Funções escondidas não são usadas.** A auditoria de 14/11 (30 dias) mostrou:
  - o desafio dos 7 dias, oferecido no momento certo, teve 659 aceites;
  - o que fica no menu quase ninguém usa: 1 amizade, 9 cutucadas, 0 convites de competição, 2 indicações de 1.838 códigos;
  - só 88 alunos já salvaram alguma palavra no Vocabulário.
- **Pushes genéricos.** O lembrete padrão é "Hora de praticar! {nome}, a Charlotte está esperando por você hoje!". Ele não diz o que fazer, quanto tempo leva nem por quê.
- **Poucos alunos voltam no dia seguinte.** A análise de 28/10 mostrou que só 17% voltam. Já entre quem fez 4 ou mais lições no primeiro dia, 38% voltam. Quem é guiado até o fim volta mais que o dobro.

**Resumo:** o aluno se sente sozinho. O app espera que ele tenha a iniciativa, e quase ninguém tem.

---

## 2. O princípio

**O Queizy é um mapa. Em qualquer tela, o aluno sabe três coisas:**

1. **Aonde vai chegar:** fluência, dividida em marcos concretos do tipo "eu consigo".
2. **Onde está agora:** o marco atual, quanto falta e em quanto tempo no ritmo dele.
3. **Qual é o próximo passo:** um só, sempre, com a Charlotte apontando.

**Regras de design que valem para tudo daqui em diante:**

| Regra | O que significa na prática |
|---|---|
| Um passo por vez | A tela inicial mostra um único próximo passo, nunca uma lista de opções. |
| A Charlotte guia | Quem indica o caminho é a Charlotte, com a voz dela. Não é um banner genérico. |
| Toda função é uma parada do caminho | Vocabulário, pronúncia, conversa, ligação e amigos aparecem quando ajudam o marco atual, não só no menu. (Regra de 14/11.) |
| O mesmo guia em todo canal | Tela inicial, fim da atividade, push, e-mail, WhatsApp e widget dizem o mesmo próximo passo. |
| Menos tela, não mais | Função nova entra substituindo algo, nunca somando cartão na tela inicial. |
| Progresso que se sente | Além de XP, o aluno conquista marcos que dizem o que ele já consegue fazer em inglês. |

---

## 3. A estrutura do mapa

```
Destino: fluência
 └─ Estágios: Primeiros passos > Novice > Inter > Advanced
     └─ Marcos "eu consigo" (2 a 4 módulos cada)
         └─ Tópicos (as unidades de hoje)
             └─ Atividades (aula, Gramática, Listening & Speaking, Role-play, Guided Chat)

Paradas de apoio, no caminho: Vocabulário, Pronúncia, Conversa livre, Ligação,
Família Queizy, amigos, desafios.
```

**O que muda de verdade:**

- **O marco.** É a peça nova. Ele agrupa módulos que já existem e dá um nome que o aluno entende ("Peço comida e faço compras"), no lugar de um nome técnico ("Contáveis e incontáveis").
- **O conteúdo pedagógico não muda.** Os marcos são uma camada por cima da trilha atual. Cada módulo ganha um campo `marco` no JSON compilado.

---

## 4. Os marcos, nível por nível (proposta para revisão)

Os marcos seguem a ordem da trilha: cada marco é um bloco de módulos em sequência, para o mapa ser uma linha só. Os nomes estão em primeira pessoa, porque o card do marco diz "Agora você consegue...".

### Primeiros passos (PN01 a PN10)

| Marco | Tópicos | Eu consigo... |
|---|---|---|
| P1 | PN01 Oi!, PN02 Por favor e obrigado, PN03 Meu nome é... | cumprimentar, agradecer e dizer meu nome |
| P2 | PN04 Não entendi!, PN05 Tudo bem?, PN06 Números e telefone | pedir ajuda quando não entendo e dizer meu telefone |
| P3 | PN07 De onde você é?, PN08 Como se escreve? | dizer de onde sou e soletrar meu nome |
| P4 | PN09 Família e coisas, PN10 Comer, beber e pagar | falar da família e pedir algo para comer |

### Novice (M01 a M24)

| Marco | Módulos | Eu consigo... |
|---|---|---|
| N1 | M01 Olá, mundo · M02 Meu mundo | me apresentar para qualquer pessoa |
| N2 | M03 Família e amigos · M04 Em casa | falar de quem eu amo e de onde moro |
| N3 | M05 Meu dia a dia · M06 O que faço (3ª pessoa) | contar como é o meu dia e o dos outros |
| N4 | M07 Habilidades · M08 Gostos · M09 Agora mesmo | dizer o que sei fazer, o que gosto e o que estou fazendo |
| N5 | M10 Comida e bebida · M11 Compras | pedir comida e fazer compras |
| N6 | M12 Comparações · M13 O melhor de tudo | comparar e escolher |
| N7 | M14 Onde estive ontem · M15 O que fiz ontem · M16 Histórias simples · M17 Não foi assim | contar o que aconteceu |
| N8 | M18 Planos pra amanhã · M19 O futuro | falar dos meus planos |
| N9 | M20 Conselhos · M21 Se isso, então aquilo | dar conselhos e falar de condições |
| N10 | M22 Conexões e fechamento · M23 Viagem, médico, telefone · M24 Reagindo na conversa | me virar em viagem e manter uma conversa |

### Inter (M01 a M23)

| Marco | Módulos | Eu consigo... |
|---|---|---|
| I1 | M01 Past events · M02 What I've done · M03 Recent or distant? · M04 We used to | contar o que vivi, com detalhes e no tempo certo |
| I2 | M05 Essential phrasal verbs | usar os phrasal verbs do dia a dia e me virar ao telefone |
| I3 | M06 Possibilities and doubts · M07 Precise quantifiers | falar de possibilidades e quantidades com precisão |
| I4 | M08 Who, which, that · M09 As... as | descrever e comparar sem travar |
| I5 | M10 General truths · M11 When, before, after | explicar regras, condições e sequências |
| I6 | M12 If I could... · M13 If I had known... · M14 Should have, could have | imaginar o que poderia ser e o que poderia ter sido |
| I7 | M15 It was done · M16 Extended passive voice | explicar processos e contar notícias |
| I8 | M17 He said that... · M18 Reported questions | contar o que os outros disseram |
| I9 | M19 Extra information · M20 I wish... | dar detalhes extras e falar de desejos |
| I10 | M21 Advanced phrasal verbs · M22 Advanced connectors · M23 Tag questions and fillers | conversar com naturalidade e organizar as ideias |

### Advanced (M01 a M24)

| Marco | Módulos | Eu consigo... |
|---|---|---|
| A1 | M01 Mixed conditionals · M02 Inversion | construir hipóteses complexas e dar ênfase |
| A2 | M03 Cleft sentences · M04 Subjunctive | destacar o que importa e sugerir com elegância |
| A3 | M05 Advanced passive · M06 Participle clauses | falar e escrever com estrutura sofisticada |
| A4 | M07 Reported speech masterclass · M08 Diplomacy and hedging | relatar e discordar com diplomacia |
| A5 | M09 Idioms · M10 Discourse markers | usar expressões e marcadores de nativo |
| A6 | M11 Connotation and register · M12 Academic writing | ajustar o registro e escrever de forma acadêmica |
| A7 | M13 Argumentation · M14 Literary language | argumentar, convencer e contar com estilo |
| A8 | M15 Phrasal verbs masterclass · M16 Word formation · M17 Ellipsis | dominar vocabulário avançado e falar com economia |
| A9 | M18 Cohesion · M19 Modal subtlety | falar longo, coeso e com nuances |
| A10 | M20 Native pronunciation · M21 Speak like a native | soar natural |
| A11 | M22 Synthesis and mastery | juntar tudo: fluência |
| Extra | M23 Business & email · M24 Cultural idioms | trabalhar em inglês e entender a cultura |

**Total:** 4 + 10 + 10 + 12 = 36 marcos. Para quem começa do zero, isso dá uma conquista concreta a cada uma ou duas semanas, no ritmo de um tópico por dia.

As trilhas da Família Queizy (Igorfina e as próximas) ficam como **paradas especiais**. Elas não entram na linha principal. O guia as oferece como recompensa ao fechar um marco: "Fechou o N2. Que tal uma rodada com o Igorfina?".

---

## 5. O próximo passo (o motor do guia)

Uma única regra decide o próximo passo de cada aluno. Todos os canais usam a mesma resposta.

### Ordem de prioridade

1. **Retomar:** atividade começada e não terminada nas últimas 24 h ("Você parou no meio do Role-play. Termina comigo? 2 minutos.").
2. **Prova do marco:** terminou os tópicos de um marco e ainda não fez a prova.
3. **Revisão rápida:** 3 ou mais palavras vencidas no Vocabulário. No máximo uma vez por dia, antes do tópico, com 1 minuto.
4. **Tópico do dia:** a próxima atividade da trilha.
5. **Parada do dia:** a função da agenda de descoberta (seção 7), depois que o tópico do dia acabou.
6. **Meta cumprida:** "Por hoje é isso. Amanhã: {próximo tópico}." Há uma atividade extra opcional, sem insistência.

### Formato de cada passo

Todo passo tem sempre os mesmos campos, para caber em qualquer canal:

| Campo | Exemplo |
|---|---|
| O quê | "De onde você é?" |
| Quanto tempo | "4 minutos" |
| Por quê | "É o último tópico para fechar o marco N1." |
| Fala da Charlotte | "Hoje você vai dizer de onde é. Bora?" |
| Destino | link direto para a atividade (abre já nela, sem passar por menus) |

### Como funciona por dentro

- **No app:** o cálculo fica no próprio app, que já conhece a trilha, o progresso e o vocabulário (`lib/nextStep.ts`).
- **No servidor:** sempre que o passo muda, o app grava o passo atual numa tabela (`user_next_step`, uma linha por aluno). O servidor dos pushes, dos e-mails e, depois, do WhatsApp lê dali. Assim não é preciso reescrever a regra no servidor, e todos os canais dizem a mesma coisa.
- **Fallback:** se o aluno ficou dias sem abrir o app, o passo gravado continua valendo, porque ele não andou.

---

## 6. Onde o guia aparece

### 6.1 Tela inicial (nova ordem)

```
[topo: sequência, XP]
[Onde estou]  Marco N1 · Me apresento para qualquer pessoa
              ████████░░  falta 1 tópico · ~1 dia no seu ritmo
[Próximo passo]  Charlotte + "De onde você é?" · 4 min   [Começar]
[Trilha]  com o balão "Comece por aqui" na atividade certa
```

**O que sai ou se junta:**

- **Cartões soltos:** revisão de vocabulário, sequência protegida e "amanhã tem mais" deixam de ser cartões. Eles viram o próximo passo quando for a vez deles. Nunca aparece mais de um aviso de cada vez.
- **Cartão do nível:** vira o bloco "Onde estou". O nível continua lá, mas o foco é o marco.
- **Família Queizy:** sai da tela inicial do aluno no primeiro marco e volta como parada especial.

### 6.2 Fim de cada atividade

- **Hoje:** a tela de conclusão comemora e mostra "Próximo: ..." só em alguns casos (pacote de 28/10).
- **Proposta:** ela sempre termina com o próximo passo e um botão grande. Ao fechar um tópico, mostra também quanto falta para o marco ("Falta 1 tópico para você conseguir se apresentar para qualquer pessoa").

### 6.3 Fechamento de marco

- **Tela própria:** a Charlotte comemora e mostra "Agora você consegue: me apresentar para qualquer pessoa", com as frases que o aluno já sabe dizer.
- **Card para compartilhar:** no Story, com @queizyapp, aproveitando o que já existe.
- **Nível completo:** ao fechar o último marco de um nível, o aluno recebe um certificado do nível.

### 6.4 Push, e-mail, WhatsApp e widget

São o mesmo próximo passo, com a fala da Charlotte (detalhes na seção 8).

---

## 7. Agenda de descoberta: cada função no seu momento

**Primeira semana:** uma função nova por dia, sempre depois do tópico do dia e ligada ao que o aluno acabou de aprender.

| Dia | Depois do tópico, a Charlotte sugere | Por que nesse momento |
|---|---|---|
| 1 | 2 minutos de conversa livre usando o que ele acabou de aprender | Ele sente que já consegue falar no primeiro dia. |
| 2 | Revisar as palavras que entraram no Vocabulário ontem (1 min) | Mostra que o app lembra por ele. |
| 3 | Pronúncia de uma frase do tópico, com nota | Feedback concreto e motivador. |
| 4 | Ligação curta com a Charlotte (minutos da degustação) | O momento "uau", depois de 3 dias de base. |
| 5 | Desafio dos 7 dias ou chamar um amigo para a sequência | O hábito já começou e agora ganha compromisso. |
| 6 | Widget da sequência na tela do celular | Lembrete permanente, sem push. |
| 7 | Resumo da semana: marco, palavras, minutos falados | Prova do progresso, que ajuda na hora da assinatura. |

**Depois da primeira semana:** o guia oferece, a cada 3 ou 4 dias, uma função que o aluno ainda não usou. A ordem é: Gramática no Practice, Estudar junto, ranking, conquistas, Evolução e aula em vídeo. Se ele já usou a função, ela sai da lista.

**Degustação:** a agenda é a mesma, comprimida nos 5 dias. O dia 4 (ligação) já está alinhado com os minutos da degustação.

---

## 8. Pushes: do genérico ao específico

Hoje existem 17 tipos de push. A regra nova: **todo push diz o próximo passo, quanto tempo leva e por quê.** Nenhum push sem ação concreta.

| Tipo | Hoje | Proposta |
|---|---|---|
| Lembrete diário | "Hora de praticar! A Charlotte está esperando por você hoje!" | "Hoje é 'De onde você é?', 4 min. É o último tópico para fechar seu primeiro marco." |
| Sequência em risco | "Segura essa sequência!" | "Seus 6 dias estão em risco. A revisão de hoje leva 1 minuto, e eu já separei as palavras." |
| Desafio da semana | título do desafio + XP | o desafio ligado ao marco atual |
| Ranking (subiu, perdeu, ameaça) | mantém | mantém, com o próximo passo no fim |
| Degustação (diário, oferta, fim) | mantém o fluxo | o texto diário passa a ser o tópico do dia, pelo nome |
| Novo: retomar | não existe | "Você parou no meio do Role-play. Termina comigo?" (até 2 h depois, uma vez) |
| Novo: marco perto | não existe | "Falta 1 tópico para você conseguir se apresentar para qualquer pessoa." |

**Limites:**

- **Frequência:** no máximo 1 push de guia por dia. Ranking e sequência em risco continuam como estão hoje, mas não saem no mesmo dia que o lembrete.
- **Horário:** o do lembrete escolhido no app.
- **Textos:** escritos com a fala da Charlotte e variados. O mesmo texto nunca se repete em 30 dias.

---

## 9. A prova do marco

Ao terminar os tópicos de um marco, o próximo passo vira a prova.

**Como funciona:**

- **Formato:** uma conversa curta com a Charlotte, de 2 a 3 minutos, em que ela cria uma situação real do marco. Exemplo para o N5: "Você está num restaurante em Nova York. Eu sou a garçonete."
- **Avaliação:** uma lista de "eu consigo" (pediu o prato, perguntou o preço, pagou). Não é uma nota de 0 a 100.
- **Passou:** recebe a tela de marco e o card.
- **Não passou:** a Charlotte diz o que faltou e indica o tópico para rever. A prova pode ser refeita sem limite.

**Formato a decidir:**

| Opção | Prós | Contras |
|---|---|---|
| A. Conversa guiada por voz dentro do app (mesma base do Guided Chat) | Custo baixo e controlado; funciona para todos | Menos impacto que uma ligação |
| B. Ligação com a Charlotte | Mais emoção, é a "prova real" | Gasta minutos de voz; o custo sobe com o número de alunos |
| C. A como padrão e B como bônus para quem tem minutos sobrando | Equilíbrio | Duas versões para manter |

**Recomendação:** opção C.

---

## 10. Medição

| Métrica | Hoje | Meta |
|---|---|---|
| Volta no dia seguinte (D1) | 17% | 25% |
| Volta no 7º dia (D7) | medir antes de começar | +5 pontos |
| Funções usadas na 1ª semana (média por aluno) | medir antes | 4 ou mais |
| Toque no próximo passo (tela inicial) | não existe | 60% dos dias com app aberto |
| Toque no push de guia | medir o lembrete atual | dobrar |
| Marcos fechados por aluno ativo por mês | não existe | 2 |

**Eventos novos:**

- `next_step_shown`, `next_step_tap` e `next_step_done`, com o tipo do passo;
- `milestone_test_start`, `milestone_test_pass` e `milestone_done`;
- `discovery_offer` e `discovery_accept`, com a função.

O /admin ganha um bloco "Guia" com esses números.

---

## 11. Fases

### Fase 1: o guia (próxima versão)

É todo JavaScript, então pode sair por OTA sem depender da loja.

1. **Motor:** `lib/nextStep.ts`, com a ordem de prioridade da seção 5, e a tabela `user_next_step`.
2. **Tela inicial:**
   - bloco único "Próximo passo";
   - cartões soltos absorvidos pelo passo;
   - o balão "Comece por aqui" como primeiro passo (já feito).
3. **Fim de cada atividade:** sempre com o próximo passo e o botão.
4. **Agenda da primeira semana:** a da seção 7, inclusive na degustação.
5. **Lembrete diário:** passa a ser específico, lendo `user_next_step`, e ganha o push de retomar.
6. **Medição:** eventos e bloco "Guia" no /admin.
7. **FAQ do suporte:** atualizada com a tela inicial nova.

Estimativa: 3 a 4 dias de trabalho, com teste no Samsung e no iPhone.

### Fase 2: os marcos (janeiro)

1. **Campo `marco` no currículo:** entra no compilador, e o conteúdo não muda.
2. **Bloco "Onde estou":** na tela inicial, com a estimativa no ritmo do aluno. O ritmo escolhido na abertura (5, 10 ou 15 min) passa a valer aqui.
3. **Tela do mapa:** o caminho inteiro do nível, com os marcos, onde o aluno está e o que vem.
4. **Tela de marco fechado:** com o card para compartilhar.
5. **Push de marco perto.**

### Fase 3: provas e certificados (fevereiro)

1. **Prova de cada marco:** no formato escolhido na seção 9.
2. **Certificado de nível.**
3. **Guia no e-mail e no WhatsApp:** o mesmo `user_next_step`.
4. **Resumo semanal:** marco, palavras e minutos falados.

### Fase 4: personalização (depois)

1. **Objetivo do aluno:** viagem, trabalho ou conversa muda a ordem das paradas e o tema das provas.
2. **Ritmo:** quem treina 15 min por dia recebe dois passos de trilha por dia.

---

## 12. Decisões do Felipe

1. **Os nomes e o agrupamento dos 36 marcos (seção 4):** aprova, ou quer ajustar algum?
2. **Prova do marco:** opção A, B ou C (recomendação: C)?
3. **Fase 1 no próximo build:** entra junto, ou sai logo depois por OTA? Como é só JavaScript, dá para soltar depois da loja sem risco.
4. **Família Queizy fora da tela inicial no primeiro marco:** aprova?
5. **Limite de 1 push de guia por dia:** aprova?
6. **Metas da seção 10:** são boas para avaliar em 30 dias?
