// ==========================================
// VYAPARVAANI — FRONTEND APPLICATION
// ==========================================

const $ = (id) => document.getElementById(id);

const currency = (amount) =>
    new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2
    }).format(Number(amount) || 0);

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

async function api(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        credentials: "same-origin",
        headers: {
            "Content-Type": "application/json",
            "Accept": "application/json",
            ...(options.headers || {})
        }
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(
            data.message ||
            data.error ||
            `Request failed (${response.status}).`
        );
    }

    return data;
}

function notify(message) {
    alert(message);
}

function setCurrentDate() {
    const dateElement = $("currentDate");
    if (!dateElement) return;

    dateElement.textContent = new Date().toLocaleDateString("en-IN", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric"
    });
}


// ==========================================
// DASHBOARD
// ==========================================

async function loadDashboard() {
    try {
        const data = await api("/api/dashboard");

        $("todaySales").textContent = currency(data.today_sales);
        $("todayExpenses").textContent = currency(data.today_expenses);
        $("todayProfit").textContent = currency(data.estimated_profit);
        $("pendingCredit").textContent = currency(data.pending_credit);
        $("totalProducts").textContent = data.total_products;
        $("lowStockCount").textContent = data.low_stock_count;

    } catch (error) {
        console.error("Dashboard error:", error);
    }
}


// ==========================================
// TRANSACTIONS
// ==========================================

async function loadTransactions() {
    try {
        const transactions = await api("/api/transactions");
        const list = $("transactionList");

        if (!list) return;

        if (!transactions.length) {
            list.innerHTML =
                '<tr><td colspan="4">No transactions recorded yet.</td></tr>';
            return;
        }

        list.innerHTML = transactions.map((item) => `
            <tr>
                <td>${escapeHTML(item.description)}</td>
                <td>
                    <span class="${item.kind === "sale" ? "stock-ok" : "low-stock"}">
                        ${escapeHTML(item.kind.toUpperCase())}
                    </span>
                </td>
                <td>${currency(item.amount)}</td>
                <td>${escapeHTML(new Date(item.created_at).toLocaleString("en-IN"))}</td>
            </tr>
        `).join("");

    } catch (error) {
        console.error("Transaction loading error:", error);
    }
}

async function saveTransaction(kind, description, amount) {
    return api("/api/transactions", {
        method: "POST",
        body: JSON.stringify({
            kind,
            description,
            amount,
            category: "General"
        })
    });
}

if ($("saleForm")) {
    $("saleForm").addEventListener("submit", async (event) => {
        event.preventDefault();

        try {
            await saveTransaction(
                "sale",
                $("saleDescription").value.trim(),
                Number($("saleAmount").value)
            );

            notify("Sale saved successfully!");
            $("saleForm").reset();
            await refreshAll();

        } catch (error) {
            notify(error.message);
        }
    });
}

if ($("expenseForm")) {
    $("expenseForm").addEventListener("submit", async (event) => {
        event.preventDefault();

        try {
            await saveTransaction(
                "expense",
                $("expenseDescription").value.trim(),
                Number($("expenseAmount").value)
            );

            notify("Expense saved successfully!");
            $("expenseForm").reset();
            await refreshAll();

        } catch (error) {
            notify(error.message);
        }
    });
}


// ==========================================
// UDHAR MANAGER
// ==========================================

async function loadCredit() {
    try {
        const customers = await api("/api/credit");
        const list = $("creditList");

        if (!list) return;

        if (!customers.length) {
            list.innerHTML =
                '<tr><td colspan="2">No customer records yet.</td></tr>';
            return;
        }

        list.innerHTML = customers.map((customer) => `
            <tr>
                <td>${escapeHTML(customer.customer)}</td>
                <td class="${customer.balance > 0 ? "low-stock" : "stock-ok"}">
                    ${currency(customer.balance)}
                </td>
            </tr>
        `).join("");

    } catch (error) {
        console.error("Credit loading error:", error);
    }
}

async function saveCredit(customer, action, amount, note = "") {
    return api("/api/credit", {
        method: "POST",
        body: JSON.stringify({
            customer,
            action,
            amount,
            note
        })
    });
}

if ($("creditForm")) {
    $("creditForm").addEventListener("submit", async (event) => {
        event.preventDefault();

        try {
            await saveCredit(
                $("customerName").value.trim(),
                $("creditAction").value,
                Number($("creditAmount").value)
            );

            notify("Customer credit entry saved!");
            $("creditForm").reset();
            await refreshAll();

        } catch (error) {
            notify(error.message);
        }
    });
}
// ==========================================
// INVENTORY
// ==========================================

async function loadProducts() {
    try {
        const products = await api("/api/products");
        const list = $("productList");

        if (!list) return;

        if (!products.length) {
            list.innerHTML =
                '<tr><td colspan="5">No products added yet.</td></tr>';
            return;
        }

        list.innerHTML = products.map((product) => {
            const low = product.quantity <= product.low_stock;

            return `
                <tr>
                    <td>${escapeHTML(product.name)}</td>
                    <td>${product.quantity}</td>
                    <td>${currency(product.unit_price)}</td>
                    <td class="${low ? "low-stock" : "stock-ok"}">
                        ${low ? "Low Stock" : "In Stock"}
                    </td>
                    <td>
                        <button type="button"
                            data-product="${product.id}"
                            data-change="-1">−</button>
                        <button type="button"
                            data-product="${product.id}"
                            data-change="1">+</button>
                    </td>
                </tr>
            `;
        }).join("");

    } catch (error) {
        console.error("Inventory loading error:", error);
    }
}

if ($("productForm")) {
    $("productForm").addEventListener("submit", async (event) => {
        event.preventDefault();

        try {
            await api("/api/products", {
                method: "POST",
                body: JSON.stringify({
                    name: $("productName").value.trim(),
                    quantity: Number($("productQuantity").value),
                    unit_price: Number($("productPrice").value || 0),
                    low_stock: 5
                })
            });

            notify("Product added successfully!");
            $("productForm").reset();
            await refreshAll();

        } catch (error) {
            notify(error.message);
        }
    });
}

if ($("productList")) {
    $("productList").addEventListener("click", async (event) => {
        const button = event.target.closest("button[data-product]");

        if (!button) return;

        try {
            await api(
                `/api/products/${button.dataset.product}/adjust`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        change: Number(button.dataset.change)
                    })
                }
            );

            await refreshAll();

        } catch (error) {
            notify(error.message);
        }
    });
}


// ==========================================
// VAANI — VOICE ASSISTANT
// ==========================================

let pendingVoiceCommand = null;
let isUnderstandingCommand = false;
let isSavingVoiceCommand = false;

const voiceInput = $("voiceCommand");
const voiceStatus = $("voiceStatus");
const voicePreview = $("voicePreview");

function showVoiceStatus(message) {
    if (voiceStatus) {
        voiceStatus.textContent = message;
    }
}

function clearVoicePreview() {
    if (voicePreview) voicePreview.hidden = true;

    [
        "voiceAmountGroup",
        "voiceCustomerGroup",
        "voiceProductGroup",
        "voiceProductPriceGroup"
    ].forEach(id => {
        if ($(id)) $(id).hidden = true;
    });
}

async function understandCommand() {
    if (isUnderstandingCommand || isSavingVoiceCommand) return;

    const command = voiceInput.value.trim();

    if (!command) {
        showVoiceStatus("Please speak or type a business command.");
        return;
    }

    isUnderstandingCommand = true;
    setVaaniVisualState("processing");

    try {
        showVoiceStatus("Vaani is understanding your command...");

        const result = await api("/api/voice/interpret", {
            method: "POST",
            body: JSON.stringify({ text: command })
        });

        if (!result.understood) {
            pendingVoiceCommand = null;
            clearVoicePreview();

            const message = result.message ||
                "Sorry, I couldn't understand that command.";

            showVoiceStatus(message);
            vaaniSpeak(message, $("language")?.value || "en-IN");
            return;
        }

        const type = result.type;

        const supportedTypes = [
            "sale",
            "expense",
            "credit_given",
            "credit_received",
            "inventory_increase",
            "inventory_decrease",
            "product_add"
        ];

        if (!supportedTypes.includes(type)) {
            pendingVoiceCommand = null;
            clearVoicePreview();

            const message = "I cannot perform that task yet.";
            showVoiceStatus(message);
            vaaniSpeak(message);
            return;
        }

        pendingVoiceCommand = {
            ...result,
            originalText: command
        };

        clearVoicePreview();

        if (type === "sale" || type === "expense") {
            $("voiceAmountGroup").hidden = false;
            $("voiceAmount").value = result.amount ?? "";

            $("previewMessage").textContent =
                type === "sale"
                    ? `Sale of ${currency(result.amount)}`
                    : `Expense of ${currency(result.amount)}`;
        }

        else if (
            type === "credit_given" ||
            type === "credit_received"
        ) {
            $("voiceAmountGroup").hidden = false;
            $("voiceCustomerGroup").hidden = false;

            $("voiceAmount").value = result.amount ?? "";

            if (result.customer) {
                $("voiceCustomer").value = result.customer;
            }

            $("previewMessage").textContent =
                type === "credit_given"
                    ? `${currency(result.amount)} given to ${result.customer}`
                    : `${result.customer} paid ${currency(result.amount)}`;
        }

        else if (
            type === "inventory_increase" ||
            type === "inventory_decrease"
        ) {
            $("voiceProductGroup").hidden = false;
            $("voiceProduct").value = result.product || "";
            $("voiceQuantity").value = result.quantity ?? "";

            $("previewMessage").textContent =
                type === "inventory_increase"
                    ? `${result.quantity} ${result.product} added to stock`
                    : `${result.quantity} ${result.product} removed from stock`;
        }

        else if (type === "product_add") {
            $("voiceProductGroup").hidden = false;
            $("voiceProductPriceGroup").hidden = false;

            $("voiceProduct").value = result.product || "";
            $("voiceQuantity").value = result.quantity ?? "";
            $("voiceProductPrice").value = result.unit_price ?? "";

            $("previewMessage").textContent =
                `New product: ${result.product} — ${result.quantity} units at ${currency(result.unit_price)} each`;
        }

        voicePreview.hidden = false;

       const confirmation =
    `${$("previewMessage").textContent}. Shall I save it?`;

        showVoiceStatus("Please review the details before saving.");
        vaaniSpeak(confirmation, $("language")?.value || "en-IN");

    } catch (error) {
        pendingVoiceCommand = null;
        clearVoicePreview();

        showVoiceStatus(error.message);
        vaaniSpeak(error.message, $("language")?.value || "en-IN");
} finally {
    isUnderstandingCommand = false;

    if (!isListening) {
        setVaaniVisualState("idle");
    }
}
}

if ($("understandBtn")) {
    $("understandBtn").addEventListener("click", understandCommand);
}
// ==========================================
// VAANI — SPEECH RECOGNITION
// ==========================================

const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

let recognition = null;
let isListening = false;
let conversationMode = false;
let vaaniTalking = false;


const voiceOrb = $("voiceOrb");
const voicePanel = $("voice");

function setVaaniVisualState(state = "idle") {
    if (!voicePanel) return;

    voicePanel.classList.remove(
        "is-listening",
        "is-processing",
        "is-speaking"
    );

    if (state !== "idle") {
        voicePanel.classList.add(`is-${state}`);
    }
}

function setOrbListening(value) {
    if (voiceOrb) {
        voiceOrb.classList.toggle("listening", value);
    }

    setVaaniVisualState(value ? "listening" : "idle");
}


if (SpeechRecognition) {
    recognition = new SpeechRecognition();

    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
        isListening = true;
        setOrbListening(true);

        showVoiceStatus("Listening... Speak your business command.");

        if ($("listenBtn")) {
            $("listenBtn").textContent = "🎙 Listening...";
        }
    };

    recognition.onresult = (event) => {
        const finalResult = Array.from(event.results)
            .filter(result => result.isFinal)
            .map(result => result[0].transcript)
            .join(" ")
            .trim();

        if (!finalResult) return;
voiceInput.value = finalResult;

const spoken = finalResult.toLowerCase().trim();

// STOP COMMANDS
const stopCommands = [
    "no thanks",
    "stop",
    "stop listening",
    "goodbye",
    "that's all",
    "thats all",
    "exit",
    "be quiet"
];

if (stopCommands.includes(spoken)) {
    conversationMode = false;

    window.speechSynthesis.cancel();
    vaaniTalking = false;

    stopVaaniListening();

    showVoiceStatus("Conversation stopped. Say Start Speaking when you want me again.");

    return;
}

// WAKE PHRASE
if (
    spoken === "hey vaani" ||
    spoken === "hey vani" ||
    spoken === "hello vaani" ||
    spoken === "hello vani"
) {
    vaaniSpeak("Yes, I'm here! How can I help you?");

    return;
}

// SAVE OR CANCEL APPROVAL
if (handleVaaniApproval(finalResult)) {
    return;
}

        showVoiceStatus("Vaani is understanding...");

        understandCommand();
    };

    recognition.onerror = (event) => {
        showVoiceStatus(
            `Voice recognition error: ${event.error}. You can type instead.`
        );
    };

    recognition.onend = () => {
        isListening = false;
        setOrbListening(false);

        if ($("listenBtn")) {
            $("listenBtn").textContent = "🎙 Start Speaking";
        }
    };

} else {
    showVoiceStatus(
        "Speech recognition is not available in this browser. Please type instead."
    );
}


if ($("listenBtn")) {
    $("listenBtn").addEventListener("click", () => {
        if (!recognition) {
            notify("Voice recognition is not supported here. Please type instead.");
            return;
        }

        if (conversationMode) {
            conversationMode = false;
            if (isListening) recognition.stop();
            if ("speechSynthesis" in window) window.speechSynthesis.cancel();
            vaaniTalking = false;
            vaaniIsSpeaking = false;
            showVoiceStatus("Conversation stopped. Tap Start Speaking when you are ready.");
            setVaaniVisualState("idle");
            $("listenBtn").textContent = "🎙 Start Speaking";
            return;
        }

        if ("speechSynthesis" in window) window.speechSynthesis.cancel();
        vaaniSpeechQueue = [];
        vaaniIsSpeaking = false;
        conversationMode = true;
        recognition.lang = $("language")?.value || "en-IN";

        try {
            recognition.start();
        } catch (error) {
            conversationMode = false;
            showVoiceStatus("Please wait a moment and try again.");
        }
    });
}
// ==========================================
// VAANI — SELECT WORKSPACE FOR EACH TASK
// ==========================================

function getWorkspaceForCommand(type) {
    const workspaceMap = {
        sale: "transactions",
        expense: "transactions",
        credit_given: "credit",
        credit_received: "credit",
        inventory_increase: "inventory",
        inventory_decrease: "inventory",
        product_add: "inventory"
    };

    return workspaceMap[type] || "voice";
}
// ==========================================
// VAANI — SAVE AFTER OWNER APPROVAL
// ==========================================

if ($("confirmVoiceBtn")) {
    $("confirmVoiceBtn").addEventListener("click", async () => {
        if (!pendingVoiceCommand || isSavingVoiceCommand) return;

        isSavingVoiceCommand = true;

       const command = pendingVoiceCommand;
const originalText = command.originalText || voiceInput.value.trim();

try {

    // Open the correct workspace for this command.
    navigateToWorkspace(getWorkspaceForCommand(command.type));
            if (
                command.type === "sale" ||
                command.type === "expense"
            ) {
                const amount = Number($("voiceAmount").value);

                if (!Number.isFinite(amount) || amount <= 0) {
                    throw new Error("Enter a valid amount greater than zero.");
                }

                await saveTransaction(
                    command.type,
                    originalText,
                    amount
                );
            }

            else if (
                command.type === "credit_given" ||
                command.type === "credit_received"
            ) {
                const amount = Number($("voiceAmount").value);
                const customer = $("voiceCustomer").value.trim();

                if (!Number.isFinite(amount) || amount <= 0) {
                    throw new Error("Enter a valid amount.");
                }

                if (!customer) {
                    throw new Error("Please enter the customer name.");
                }

                const action =
                    command.type === "credit_given" ? "given" : "received";

                await saveCredit(customer, action, amount, originalText);
            }

            else if (
                command.type === "inventory_increase" ||
                command.type === "inventory_decrease"
            ) {
                const productName = $("voiceProduct").value.trim();
                const quantity = Number($("voiceQuantity").value);

                if (
                    !productName ||
                    !Number.isInteger(quantity) ||
                    quantity <= 0
                ) {
                    throw new Error("Enter a valid product and quantity.");
                }

                const products = await api("/api/products");

                const product = products.find(item =>
                    item.name.trim().toLowerCase() === productName.toLowerCase()
                );

                if (!product) {
                    throw new Error(
                        `Product "${productName}" was not found. Add it to inventory first.`
                    );
                }

                const change =
                    command.type === "inventory_increase"
                        ? quantity
                        : -quantity;

                await api(`/api/products/${product.id}/adjust`, {
                    method: "POST",
                    body: JSON.stringify({ change })
                });
            }

            else if (command.type === "product_add") {
                const productName = $("voiceProduct").value.trim();
                const quantity = Number($("voiceQuantity").value);
                const unitPrice = Number($("voiceProductPrice").value);

                if (
                    !productName ||
                    !Number.isInteger(quantity) ||
                    quantity <= 0
                ) {
                    throw new Error("Enter a valid product name and quantity.");
                }

                if (!Number.isFinite(unitPrice) || unitPrice < 0) {
                    throw new Error("Enter a valid product price.");
                }

                await api("/api/products", {
                    method: "POST",
                    body: JSON.stringify({
                        name: productName,
                        quantity,
                        unit_price: unitPrice,
                        low_stock: 5
                    })
                });
            }

            else {
                throw new Error("Unsupported voice command.");
            }

            // Clear the pending action only after the server confirms saving.
            pendingVoiceCommand = null;

            clearVoicePreview();

            voiceInput.value = "";

            [
                "voiceAmount",
                "voiceCustomer",
                "voiceProduct",
                "voiceQuantity",
                "voiceProductPrice"
            ].forEach(id => {
                if ($(id)) $(id).value = "";
            });

            showVoiceStatus("Saved successfully!");

      await refreshAll();

// Return to Vaani's Command Centre.
navigateToWorkspace("voice");

notify("Details saved successfully!");

            vaaniSpeak(
                "Saved successfully! Your business records have been updated. What would you like me to do next?",
                $("language")?.value || "en-IN"
            );

} catch (error) {
    navigateToWorkspace("voice");
    showVoiceStatus(error.message);
    notify(error.message);
        } finally {
            isSavingVoiceCommand = false;
        }
    });
}


// ==========================================
// CANCEL VOICE COMMAND
// ==========================================

if ($("cancelVoiceBtn")) {
    $("cancelVoiceBtn").addEventListener("click", () => {
        pendingVoiceCommand = null;
        clearVoicePreview();

        voiceInput.value = "";

        showVoiceStatus("Command cancelled. Nothing was saved.");

        vaaniSpeak(
            "No problem. Nothing has been saved. What would you like me to do next?",
            $("language")?.value || "en-IN"
        );
    });
}
// ==========================================
// VAANI — SPEECH ENGINE
// ==========================================
// ==========================================
// VAANI — FEMALE VOICE ENGINE
// ==========================================

let vaaniSpeechQueue = [];
let vaaniIsSpeaking = false;

let vaaniFemaleVoice = null;

function selectVaaniVoice() {
    const voices = window.speechSynthesis.getVoices();

    const femaleNames =
        /zira|samantha|aria|jenny|sonia|heera|hazel|susan|google.*female|female/i;

    const language = $("language")?.value || "en-IN";
    const languageCode = language.split("-")[0].toLowerCase();

    const femaleVoices = voices.filter(voice =>
        femaleNames.test(voice.name)
    );

    vaaniFemaleVoice =
        femaleVoices.find(voice =>
            voice.lang.toLowerCase().startsWith(languageCode)
        ) ||
        femaleVoices.find(voice =>
            voice.lang.toLowerCase().startsWith("en")
        ) ||
        femaleVoices[0] ||
        null;

    console.log(
        "Vaani selected voice:",
        vaaniFemaleVoice?.name || "No female voice found"
    );
}

if ("speechSynthesis" in window) {
    selectVaaniVoice();

    window.speechSynthesis.onvoiceschanged = selectVaaniVoice;
}



function vaaniSpeak(message, language = "en-IN") {
    if (!("speechSynthesis" in window)) return;
    if (!message || !message.trim()) return;

    window.speechSynthesis.cancel();

    vaaniTalking = false;
    vaaniSpeechQueue = [];
    vaaniIsSpeaking = false;

    setVaaniVisualState("idle");

    selectVaaniVoice();

    const speech = new SpeechSynthesisUtterance(message);

    if (vaaniFemaleVoice) {
        speech.voice = vaaniFemaleVoice;
    }

    speech.lang = language;
    speech.rate = 0.92;
    speech.pitch = 1.12;
    speech.volume = 1;

    vaaniTalking = true;
    vaaniIsSpeaking = true;

    // Activate Vaani's speaking animation.
    setVaaniVisualState("speaking");

    speech.onend = () => {
        vaaniTalking = false;
        vaaniIsSpeaking = false;

        setVaaniVisualState("idle");

        // Resume listening after Vaani finishes speaking.
        if (conversationMode) {
            resumeVaaniConversation();
        }
    };

    speech.onerror = (event) => {
        console.warn("Vaani speech error:", event.error);

        vaaniTalking = false;
        vaaniIsSpeaking = false;

        setVaaniVisualState("idle");

        if (conversationMode) {
            resumeVaaniConversation();
        }
    };

    window.speechSynthesis.speak(speech);
}

// ==========================================
// DASHBOARD WORKSPACE + INITIAL DATA LOAD
// ==========================================

async function refreshAll() {
    await Promise.allSettled([
        loadDashboard(),
        loadTransactions(),
        loadCredit(),
        loadProducts()
    ]);
    if ($("refreshBtn")) {
    $("refreshBtn").addEventListener("click", async () => {
        await refreshAll();
        notify("Business data refreshed successfully!");
    });
}
}

function navigateToWorkspace(sectionId) {
    const section = $(sectionId);
    if (!section) return;

    document.querySelectorAll(".sidebar-nav .nav-link[href^='#']").forEach(link => {
        link.classList.toggle("active", link.getAttribute("href") === `#${sectionId}`);
    });

    section.scrollIntoView({ behavior: "smooth", block: "start" });
}

function bindWorkspaceNavigation() {
    document.querySelectorAll(".sidebar-nav .nav-link[href^='#']").forEach(link => {
        link.addEventListener("click", event => {
            const sectionId = link.getAttribute("href").slice(1);
            if (!$(sectionId)) return;
            event.preventDefault();
            navigateToWorkspace(sectionId);
        });
    });
}

// ==========================================
// VAANI CONVERSATION APPROVAL + LISTENING
// ==========================================

function stopVaaniListening() {
    conversationMode = false;
    if (recognition && isListening) {
        try { recognition.stop(); } catch (_) { /* already stopped */ }
    }
}

function resumeVaaniConversation() {
    if (!conversationMode || !recognition || isListening || vaaniIsSpeaking || isSavingVoiceCommand) return;
    window.setTimeout(() => {
        if (!conversationMode || !recognition || isListening || vaaniIsSpeaking || isSavingVoiceCommand) return;
        recognition.lang = $("language")?.value || "en-IN";
        try { recognition.start(); } catch (_) { /* browser may still be closing the previous session */ }
    }, 350);
}

function handleVaaniApproval(spokenText) {
    if (!pendingVoiceCommand) return false;

    const spoken = String(spokenText || "").trim().toLowerCase();
    const yes = /^(yes|yeah|yep|okay|ok|confirm|save|go ahead|do it|ಹೌದು|हाँ)(\b|$)/i.test(spoken);
    const no = /^(no|nope|cancel|don't save|do not save|ಬೇಡ|नहीं)(\b|$)/i.test(spoken);

    if (yes) {
        showVoiceStatus("Confirming and saving your business record...");
        $("confirmVoiceBtn")?.click();
        return true;
    }

    if (no) {
        $("cancelVoiceBtn")?.click();
        return true;
    }

    return false;
}

// ==========================================
// OWNER PROFILE + ACCOUNT MENU
// ==========================================

function openProfileModal() {
    const modal = $("vvProfileModal");
    if (!modal) return;
    modal.hidden = false;
    document.body.classList.add("vv-modal-open");
    window.setTimeout(() => $("vvProfileOwner")?.focus(), 50);
}

function closeProfileModal() {
    const modal = $("vvProfileModal");
    if (!modal) return;
    modal.hidden = true;
    document.body.classList.remove("vv-modal-open");
}

async function loadAccountProfile(openWhenMissing = false) {
    try {
        const result = await api("/api/profile");
        const profile = result.profile || {};
        const owner = profile.owner_name || "My Account";
        const business = profile.business_name || "Complete your profile";

        if ($("vvOwnerName")) $("vvOwnerName").textContent = owner;
        if ($("vvBusinessName")) $("vvBusinessName").textContent = business;
        if ($("vvMenuBusinessName")) $("vvMenuBusinessName").textContent = profile.business_name || "Business profile not set";
        if ($("vvAccountEmail")) $("vvAccountEmail").textContent = result.email || "Signed-in account";
        if ($("vvAccountAvatar")) $("vvAccountAvatar").textContent = (owner.trim()[0] || "V").toUpperCase();

        if ($("vvProfileOwner")) $("vvProfileOwner").value = profile.owner_name || "";
        if ($("vvProfileBusiness")) $("vvProfileBusiness").value = profile.business_name || "";
        if ($("vvProfileType")) $("vvProfileType").value = profile.business_type || "";
        if ($("vvProfileLanguage")) $("vvProfileLanguage").value = profile.preferred_language || "English";

        if (openWhenMissing && !result.exists) openProfileModal();
        return result;
    } catch (error) {
        console.error("Profile loading error:", error);
        if ($("vvBusinessName")) $("vvBusinessName").textContent = "Profile unavailable";
        return null;
    }
}

function bindAccountControls() {
    const toggle = $("vvAccountToggle");
    const menu = $("vvAccountMenu");
    const account = $("vvAccount");

    if (toggle && menu && account) {
        toggle.addEventListener("click", () => {
            const opening = menu.hidden;
            menu.hidden = !opening;
            toggle.setAttribute("aria-expanded", String(opening));
        });

        document.addEventListener("click", event => {
            if (!account.contains(event.target)) {
                menu.hidden = true;
                toggle.setAttribute("aria-expanded", "false");
            }
        });
    }

    $("vvEditProfile")?.addEventListener("click", async () => {
        if (menu) menu.hidden = true;
        await loadAccountProfile(false);
        if ($("vvProfileMessage")) $("vvProfileMessage").textContent = "";
        openProfileModal();
    });

    $("vvProfileClose")?.addEventListener("click", closeProfileModal);
    $("vvProfileCancel")?.addEventListener("click", closeProfileModal);
    $("vvProfileModal")?.addEventListener("click", event => {
        if (event.target.matches("[data-close-profile='true']")) closeProfileModal();
    });

    $("vvProfileForm")?.addEventListener("submit", async event => {
        event.preventDefault();
        const saveButton = $("vvProfileSave");
        const message = $("vvProfileMessage");
        saveButton.disabled = true;
        saveButton.textContent = "Saving...";
        message.textContent = "Saving your profile...";

        try {
            await api("/api/profile", {
                method: "POST",
                body: JSON.stringify({
                    owner_name: $("vvProfileOwner").value.trim(),
                    business_name: $("vvProfileBusiness").value.trim(),
                    business_type: $("vvProfileType").value.trim(),
                    preferred_language: $("vvProfileLanguage").value
                })
            });
            await loadAccountProfile(false);
            message.textContent = "Profile saved successfully.";
            window.setTimeout(closeProfileModal, 500);
        } catch (error) {
            message.textContent = error.message || "Could not save your profile.";
        } finally {
            saveButton.disabled = false;
            saveButton.innerHTML = 'Save profile <span>→</span>';
        }
    });

    $("vvLogout")?.addEventListener("click", async () => {
        const button = $("vvLogout");
        if (!window.confirm("Are you sure you want to sign out?")) return;
        button.disabled = true;
        button.textContent = "Signing out...";
        try {
            const response = await fetch("/logout", { method: "POST", credentials: "same-origin" });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.success) throw new Error(result.message || "Logout failed.");
            window.location.replace(result.redirect || "/login");
        } catch (error) {
            button.disabled = false;
            button.textContent = "Sign out ↗";
            notify(error.message || "Could not sign out. Please try again.");
        }
    });
}

function speakStartupGreeting() {
    if (window.__vaaniStartupGreetingPlayed) return;
    window.__vaaniStartupGreetingPlayed = true;
    const language = $("language")?.value || "en-IN";
    const greetings = {
        "en-IN": "Welcome to VyaparVaani! I am Vaani, your business assistant. How can I help you today?",
        "hi-IN": "VyaparVaani में आपका स्वागत है! मैं वाणी हूँ, आपकी बिज़नेस सहायक। आज मैं आपकी क्या मदद कर सकती हूँ?",
        "kn-IN": "VyaparVaaniಗೆ ಸ್ವಾಗತ! ನಾನು ವಾಣಿ, ನಿಮ್ಮ ವ್ಯವಹಾರದ ಸಹಾಯಕಿ. ಇಂದು ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?"
    };
    const message = greetings[language] || greetings["en-IN"];
    showVoiceStatus(message);
    vaaniSpeak(message, language);
}
async function initializeVyaparVaani() {
    setCurrentDate();
    bindWorkspaceNavigation();
    bindAccountControls();
    await refreshAll();
    await loadAccountProfile(true);

    // Vaani startup greeting
    window.setTimeout(speakStartupGreeting, 900);

    const startingSection = window.location.hash.slice(1);
    if (startingSection && $(startingSection)) navigateToWorkspace(startingSection);
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeVyaparVaani, { once: true });
} else {
    initializeVyaparVaani();
}
