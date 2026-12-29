# Correções automáticas dos exercícios

Registro da rotina diária "Correção diária: onde os alunos travam". Cada linha: data, onde, antes, depois, motivo e números.
Números sem a equipe (institucional, fora do ranking, e-mails da equipe).

## 21/11/2026 (janela de 72 h, desde 18/11 12h UTC, porque as rotinas de 19/11 e 20/11 não concluíram)

1. **Novice M01 / N01, gramática 1 (multiple_choice "_____ to meet you!")**
   - Antes: opções Nice / Good / Happy; explicação dizia que "Good to meet you" também existe.
   - Depois: opções Nice / Fine / Happy; explicação mantém que "Good to meet you" existe e explica por que "Fine to meet you" não se usa.
   - Motivo: falha da correção. "Good to meet you" é inglês correto (a própria explicação dizia isso) e era reprovado.
   - Números (72 h): 3 alunos escolheram "Good" e foram reprovados; 31 alunos fizeram o exercício.

2. **Novice M01 / N01, gramática 3 (word_bank "Good _____, everyone!")**
   - Antes: "Good _____, everyone!", sem dica.
   - Depois: "It's 8 a.m. Good _____, everyone!", com a dica "São 8 da manhã e você chega cumprimentando o grupo".
   - Motivo: enunciado ambíguo. Sem saber a hora, "Good night, everyone!" (ao sair à noite) também é inglês correto; o exercício quer o cumprimento da manhã.
   - Números (72 h): 12 alunos escolheram "night" e 1 "noon" (13 de 36 tentativas, 36% de erro, 32 alunos).

3. **Igorfina M01 / F01, gramática 1 (multiple_choice "_____! Can you help me?")**
   - Antes: sem dica.
   - Depois: dica "Cumprimento para puxar conversa com alguém (o \"oi\")".
   - Motivo: enunciado pouco claro. Alunos escolhem "Sorry" (que a própria trilha aceita para chamar a atenção em outro exercício).
   - Números (72 h): 4 alunos escolheram "Sorry" (5 reprovações em 17 tentativas).

## 21/11/2026 (decisão do Felipe, depois da rotina)

- **Novice N01, "_____ to meet you!"**: "Happy" passa a ser aceito (Accepts), com a explicação de que soa menos natural que "Nice". Motivo: "Happy to meet you" é inglês usado; 2 alunos reprovados.
- **Igorfina F01, "_____! Can you help me?"**: "Sorry" passa a ser aceito (Accepts), com a explicação de que funciona como "desculpe incomodar". Motivo: coerência com outro exercício da trilha que aceita "Sorry" para chamar a atenção; 4 alunos reprovados.

## 04/12/2026 (feita à mão; a rotina do dia travou)

1. **Novice M01 / N03, gramática 10 (read_answer "De onde Anna é?")**
   - Antes: "De onde Anna é?".
   - Depois: "De onde Anna é? (responda em inglês)".
   - Motivo: enunciado em português leva o aluno a responder em português ("Itália"), e o gabarito é "Italy".

2. **Novice M01 / N05, gramática 5 (fill_gap "Goodbye! Have a _____ day.")**
   - Antes: aceitava nice / great / good / wonderful / lovely.
   - Depois: aceita também "happy"; a explicação diz que "Have a happy day" também vale, mas soa menos natural no dia a dia (prefira "nice").
   - Motivo: falha da correção. "Have a happy day" é inglês correto.

3. **Igorfina M04 / F17, gramática 3 (word_bank "Oops, my _____! I hit your water bottle.")**
   - Antes: opções bad / sorry / wrong / fault.
   - Depois: opções bad / sorry / wrong / good; a explicação diz que "My fault" (minha culpa) também existe, mas é mais sério.
   - Motivo: falha da correção. "My fault" é inglês correto e era reprovado.

4. **Correção de respostas digitadas (lib/grammarAnswer.ts)**
   - Depois: "ser" vale como "see", como já vale "tô" por "to".
   - Motivo: o teclado em português troca "See" por "Ser" ("Ser you next week").

Ficam como estão (erro real de iniciante, 3 a 5 alunos cada): Are, Is, are, is, from, This, How, Take, "My name is Ana." e hand.

## 09/12/2026 (decisão do Felipe, a partir do e-mail do dia)

1. **Novice M02 / N02, gramática 1 (multiple_choice "_____ minutes left!")**
   - Antes: "_____ minutes left!", sem o número.
   - Depois: "_____ (30) minutes left!", e a explicação ensina a diferença de força: "THIR-ty" x "thir-TEEN".
   - Motivo: enunciado ambíguo. "Thirteen minutes left!" também é inglês correto (8 reprovações, 7 alunos).

2. **Novice M02 / N03, gramática 3 (word_bank "He is from the _____.")**
   - Depois: "USA" também vale (Accepts). A explicação diz que "America" vai sem "the" ("He is from America").
   - Motivo: falha da correção. "from the USA" é inglês correto (7 alunos reprovados). "America" continua errado nesta frase porque "the America" não existe.

3. **Novice M02 / N04, gramática 5 (fill_gap "My friend is _____.")**
   - Depois: "My friend is from Italy. She is _____."
   - Motivo: enunciado ambíguo. Sem o país na frase, alunos responderam a própria nacionalidade ("Brazilian", 5 alunos).

4. **Novice M02 / N01, gramática 9 (fix_error "She is sixt years old.")**
   - Depois: "She is sixt (16) years old.", com a dica "16 em inglês (six + teen)".
   - Motivo: alunos corrigiam para "six" (4 alunos).

5. **Novice M02 / N02, fala ("She is fifty.", "He is thirty-three.", "The temperature is thirty degrees.")**
   - Depois: o "Focus" da frase ensina onde vai a força: "50 = FIF-ty, força no começo (15 é fif-TEEN)"; "33 = THIR-ty THREE, língua entre os dentes no th".
   - Motivo: o reconhecimento entendeu "She is 15" (17 vezes) e "He is 23". A correção continua igual: aceitar 15 por 50 seria aprovar o erro. Algarismo certo ("She is 50") já passava.

Fica como está: **Inter M01, fala "I was studying at 8pm."**. Quando o reconhecimento entende "I was study at 8 p.m", a nota é 83% e o aluno passa (4 de 4 vezes). As reprovações da frase foram áudio vazio (microfone), não o "-ing".

## 29/12/2026 (decisão do Felipe)

1. **Igorfina M01 / F03, gramática (fix_error "Do you know where is the bus?")**
   - Depois: "Do you know where the bus stop is?" também vale (Accepts).
   - Motivo: falha da correção. A resposta é inglês correto e mantém a ordem certa depois de "where".

2. **Igorfina M04 / F20, gramática (word_bank "Oops, my _____! I spilled your soda.")**
   - Antes: opções bad / fault / sorry / wrong. Depois: bad / good / sorry / wrong.
   - A explicação acrescenta: "My fault" (minha culpa) também existe, mas é mais sério.
   - Motivo: enunciado ambíguo. "My fault" também cabe na frase.

3. **Igorfina M04 / F17, gramática (word_bank "A: Sorry I'm late! B: No _____, bro. It's all good.")**
   - Antes: opções worries / way / bad / real. Depois: worries / worry / bad / real.
   - A explicação acrescenta: Sempre no plural: "no worry" não existe.
   - Motivo: "No way" confundia com a resposta. A opção nova treina o plural, que é a dica do exercício.

4. **Igorfina M04 / F20, gramática (word_bank "A: Sorry! B: No _____, bro. It happens.")**
   - Antes: opções worries / way / bad / real. Depois: worries / worry / bad / real.
   - Motivo: o mesmo da F17. "No way" confundia com a resposta, e a opção nova treina o plural.
