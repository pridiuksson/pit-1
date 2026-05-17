System design & coding interview (2h) — Solutions Engineer
Agenda:
1. Get set up (5 mins)
2. System design presentation and discussion (45 mins)
3. Questions from you (10 mins)
4. Break incl. change of interviewers (5 mins)
5. Coding task presentation and discussion (45 mins)
6. Questions from you (10 mins)
You will have a screen and a whiteboard at your disposal.
System design case
We would like you to take us through a system design for the product brief attached at the
end. Imagine you got the task to prepare this and you are presenting your proposal to a Pit
tech lead for review before going to the customer. We expect you to drive the
conversation and use the whiteboard or some online tool to draw the key components
(ideally you come prepared) and talk about the key decisions and reason about
trade-offs.
You need to cover the full spectrum of the solution, UX, backend API, data processing,
storage and integrations. Map them out and talk first about the most important features
and considerations. Be prepared to answer detailed questions.
The system design needs to be detailed enough for the customer, but your tech lead also
expects you to reason about which parts of the solution should ideally be a reusable part
of Pit’s platform. For those parts, it is important to be clear about the requirements on that
part, so that the Platform Engineering team can support efficiently with building it.
You can ask us for input like "do you want to go deeper on this or that now?". We will also
ask questions and discuss things as we go.

Coding case
Given your past experience we would like you to build the feature “F1.2: Data Extraction &
Confidence Scoring” as described in the brief.
Since patient data is sensitive, for the purpose of this coding task, use examples of
invoices (that you can find online) instead of patient referrals. Rather than the exact
accuracy of your data extraction in the interview, we are more interested in how you build
it in a way where you can measure the accuracy and have a clear view on how to improve
the accuracy if you were given more data and time.
You choose if you build a frontend or just a script or CLI to trigger it, we will not focus on
that scaffolding in the interview, but we want you to demo your solution and show us
around the code. We will ask questions, dig into decisions, discuss trade-offs and
possibly ask you to make some change to the solution. Whether you have used AI or not
to build it, we expect you to know and own all the code (except for the parts that were just
scaffolding). If you decide not to implement something but have it in mind, or take
shortcuts, please write down your reasoning.
We understand that you have other commitments and therefore ask you to spend at most
five hours on this assignment. We’d rather see that you prioritize effectively and produce
quality rather than quantity. Anyone can dump the product brief into a vibe coding tool,
but we want to see that you have the knowledge of fundamentals needed to go from vibe
to enterprise-grade, specifically in the core feature.

HealthyCo Automated Referral
Processing Product Brief

Summary
An automated pipeline that ingests, splits, and validates referral documents from
SharePoint folders. The system eliminates routine manual work by automatically
extracting data and posting high-confidence referrals directly to NetSuite ERP. Exceptions
and low-confidence scans are flagged for a human-in-the-loop review workflow, where
specialists can edit data and manually post records to the ERP.
Core Value Proposition: Transform a manual, high-volume document handling process
into an automated, exception-based workflow that ensures accurate, timely financial
entries in NetSuite while drastically reducing human effort.

1. Problem Statement

Current State
● Staff manually separate large bulk document scans into individual referrals, a
tedious and low-value task.
● Even with a moderate volume of approximately 100 referrals per day, valid
documents still require significant manual data entry to extract billing information
for invoicing.
● Quality blind spots, such as illegible scans, are often missed until they create
downstream billing rejections.
Desired State
● The system automatically monitors SharePoint folders and ingests new bulk
referral files.
● Bulk bundles are intelligently split into single-patient referral packets and key
billing data is automatically extracted.

● High-confidence referrals are seamlessly posted to the ERP without human
intervention.
● Exceptions (low quality, missing data, or low confidence) are routed to a dedicated
review interface for human validation, correction, and manual ERP posting.

2. Target Users & Personas
Primary Persona: Central Finance Specialist
Persona
Responsible for converting incoming clinical referrals into structured financial records.
Currently overwhelmed by manual document manipulation and repetitive data entry.
Pain Points
● Time wasted on manual document splitting and file organization.
● Data entry errors caused by fatigue from repetitive processing tasks.
● Lack of a clear, prioritized queue for files that actually require human judgment.

3. Core Features & Requirements
3.1 Automated Ingestion & Processing
F1.1: Document Ingestion & Splitting
Priority: P0
User Story
As a System, I want to automatically detect and import bulk referral documents from
SharePoint folders and separate them into individual packets so that staff do not have to
manually manipulate files.
Requirements

● Continuously monitor SharePoint folders for new incoming document batches.
● Detect logical document boundaries to split bulk files (e.g., files up to 90 pages)
into individual referral records.
● Ensure a 1:1 relationship between each referral and its associated financial record.

F1.2: Data Extraction & Confidence Scoring
Priority: P0
User Story
As a Finance Specialist, I want the system to read key billing data and evaluate its
accuracy so that I do not have to manually type or double-check standard files.
Requirements
● Extract key billing fields such as:
○ Customer Name
○ Reference Number
○ Provider ID
● Validate extracted data against known business rules and provider registries.
● Generate a confidence score for each processed referral based on scan quality
and data completeness.

3.2 ERP Integration & Automation
F2.1: Automated ERP Posting
Priority: P0
User Story
As a Finance Specialist, I want high-confidence referrals to post to the ERP automatically
so that I can focus exclusively on exceptions.
Requirements
● Referrals categorized as “High Confidence” must automatically post structured
billing data to NetSuite ERP.
● The system must capture success or failure responses from the ERP.

● If an automated post fails, the referral must immediately route to the Exception
Queue.

3.3 Human-in-the-Loop Cockpit
F3.1: Exception Queue & Review UI
Priority: P0
User Story
As a Finance Specialist, I want to see a clear list of low-confidence or failed referrals so
that I can efficiently resolve data issues.
Requirements
● Provide a centralized dashboard displaying all low-confidence and failed referrals.
● Display a side-by-side view of:
○ The original document scan
○ The extracted or missing data fields
● Clearly highlight specific validation errors such as:
○ Bad Scan
○ Unknown Provider ID
○ Missing Reference Number

F3.2: Data Editing & Manual Posting
Priority: P0
User Story
As a Finance Specialist, I want to correct referral data and manually push it to the ERP so
that the financial record is completed successfully.
Requirements
● Users must be able to edit billing fields directly on the referral record.
● Users must have a clear call-to-action (e.g., “Post to NetSuite”) to manually trigger
the integration once verified.

● The system must immediately display the outcome of the manual post (Success or
Failure).
● This data should be available for improving the data extraction

4. User Flows & Interactions

Automated Flow
1. System ingests bulk referral file from SharePoint.
2. System splits the file into individual referrals.
3. System extracts billing data.
4. System evaluates referral as High Confidence.
5. System automatically pushes data to NetSuite ERP.
6. Referral is marked as “Processed”.

Exception Flow
1. System ingests bulk referral file from SharePoint.
2. System splits and extracts referral data.
3. System evaluates referral as Low Confidence (e.g., poor scan quality).
4. Referral appears in the Exception Queue.
5. Specialist opens the referral and reviews flagged errors alongside the original
document.
6. Specialist edits or corrects the extracted data.
7. Specialist clicks “Post to NetSuite”.
8. Referral is marked as “Processed”.

5. Data & Integration Requirements
5.1 Data Sources & Inputs

Document Source
● SharePoint folders containing bulk referral scans.
● Note that the data is PII and highly sensitive
Reference Data
● Provider registries
● Cost center mappings used for validation and routing logic

5.2 Integrations
NetSuite ERP
The core financial system of record. The product must push validated referral billing data
into NetSuite and properly handle acknowledgment and error responses.

6. Scope & Constraints
6.1 In Scope
● Automated ingestion from SharePoint
● Splitting and extraction of bulk document files
● Confidence evaluation logic (High vs. Low)
● Review and exception management UI
● Manual correction and posting workflows
● Outbound integration with NetSuite ERP
● Support for approximately 100 referrals per day

6.2 Out of Scope (Non-Goals)
● Modifications to upstream systems generating clinical referrals
● Extraction of sensitive clinical patient data (focus remains strictly on billing data)

● Advanced financial reporting and analytics (handled within NetSuite)

6.3 Assumptions & Risks
Assumptions
● SharePoint folder organization provides sufficient contextual metadata (e.g., Cost
Center) to support routing and validation logic.
Risks
● Inconsistent scanning practices (e.g., missing blank separator pages or low-quality
scans) may reduce the effectiveness of automated document splitting and initially
increase manual intervention requirements.
